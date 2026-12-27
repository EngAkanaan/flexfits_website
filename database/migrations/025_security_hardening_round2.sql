-- 025_security_hardening_round2.sql  (FLEX security review, 2026-12-27)
-- 1) Remove legacy PUBLIC policies on products (any signed-in user could INSERT products).
-- 2) Cap stock holds: max TTL, max extend, max lifetime, max qty per line and per session.
-- 3) Server-side prices/totals: order_items.price from products, orders.total + delivery_fee
--    recomputed from items and store_settings. Client values are ignored for guests.
-- 4) Guest order limits: field lengths, email shape, per-phone and global flood limits.
-- 5) Function hygiene: revoke anon on admin RPCs, drop stale overload, pin search_path.
-- 6) is_admin(): requires aal2 once the admin has a verified MFA factor.

BEGIN;

-- 1) legacy products policies --------------------------------------------------------
DROP POLICY IF EXISTS "Allow authenticated write access" ON public.products;
DROP POLICY IF EXISTS "Allow authenticated update access" ON public.products;
DROP POLICY IF EXISTS "Allow anonymous read access" ON public.products;

-- 2) stock hold caps -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reserve_product_stock_fcfs(
  p_session_id text, p_product_id text, p_size text, p_quantity integer,
  p_ttl_seconds integer DEFAULT 600, p_existing_reservation_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(ok boolean, message text, reservation_id uuid, expires_at timestamp with time zone, available_after integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  c_max_line_qty CONSTANT INTEGER := 5;
  c_max_session_qty CONSTANT INTEGER := 10;
  c_max_ttl CONSTANT INTEGER := 900;
  v_row JSONB;
  v_now TIMESTAMP WITH TIME ZONE := NOW();
  v_exp TIMESTAMP WITH TIME ZONE;
  v_size_token TEXT;
  v_has_size_stock BOOLEAN;
  v_size_left INTEGER := 0;
  v_total_left INTEGER := 0;
  v_existing_qty INTEGER := 0;
  v_reserved_others INTEGER := 0;
  v_session_other_qty INTEGER := 0;
  v_target_qty INTEGER;
  v_reservation_id UUID;
BEGIN
  IF LENGTH(COALESCE(TRIM(p_session_id), '')) < 32 THEN
    RETURN QUERY SELECT false, 'Reservation session is required.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  IF COALESCE(TRIM(p_product_id), '') = '' OR COALESCE(TRIM(p_size), '') = '' THEN
    RETURN QUERY SELECT false, 'Product and size are required.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  IF COALESCE(p_quantity, 0) <= 0 THEN
    RETURN QUERY SELECT false, 'Reservation quantity must be positive.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  UPDATE stock_reservations sr
  SET status = 'released', released_at = COALESCE(sr.released_at, v_now)
  WHERE sr.status = 'active' AND sr.expires_at <= v_now;

  SELECT to_jsonb(p)
  INTO v_row
  FROM products p
  WHERE COALESCE(NULLIF(to_jsonb(p)->>'Product_ID', ''), NULLIF(to_jsonb(p)->>'id', '')) = p_product_id
  LIMIT 1
  FOR UPDATE;

  IF v_row IS NULL THEN
    RETURN QUERY SELECT false, 'Product not found.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  v_size_token := UPPER(TRIM(COALESCE(p_size, '')));
  v_has_size_stock := (v_row ? 'size_stock') AND jsonb_typeof(v_row->'size_stock') = 'array';

  IF p_existing_reservation_id IS NOT NULL THEN
    SELECT COALESCE(sr.quantity, 0)
    INTO v_existing_qty
    FROM stock_reservations sr
    WHERE sr.id = p_existing_reservation_id
      AND sr.session_id = p_session_id
      AND sr.product_id = p_product_id
      AND LOWER(COALESCE(sr.size, '')) = LOWER(p_size)
      AND sr.status = 'active'
      AND sr.expires_at > v_now
    FOR UPDATE;
  END IF;

  v_target_qty := CASE WHEN p_existing_reservation_id IS NULL THEN p_quantity ELSE COALESCE(v_existing_qty, 0) + p_quantity END;

  IF v_target_qty > c_max_line_qty THEN
    RETURN QUERY SELECT false, 'You can reserve at most 5 of one item.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(sr.quantity), 0)
  INTO v_session_other_qty
  FROM stock_reservations sr
  WHERE sr.session_id = p_session_id
    AND sr.status = 'active'
    AND sr.expires_at > v_now
    AND (p_existing_reservation_id IS NULL OR sr.id <> p_existing_reservation_id);

  IF v_session_other_qty + v_target_qty > c_max_session_qty THEN
    RETURN QUERY SELECT false, 'Your cart is full. Check out or remove an item first.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  IF v_has_size_stock THEN
    SELECT GREATEST(
      0,
      COALESCE(
        NULLIF(entry->>'left', '')::INTEGER,
        GREATEST(0, COALESCE(NULLIF(entry->>'stock', '')::INTEGER, 0) - COALESCE(NULLIF(entry->>'sold', '')::INTEGER, 0)),
        0
      )
    )
    INTO v_size_left
    FROM jsonb_array_elements(v_row->'size_stock') AS entry
    WHERE UPPER(TRIM(COALESCE(entry->>'size', ''))) = v_size_token
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN QUERY SELECT false, 'Selected size is unavailable.', NULL::UUID, NULL::TIMESTAMPTZ, 0;
      RETURN;
    END IF;

    SELECT COALESCE(SUM(sr.quantity), 0)
    INTO v_reserved_others
    FROM stock_reservations sr
    WHERE sr.product_id = p_product_id
      AND LOWER(COALESCE(sr.size, '')) = LOWER(p_size)
      AND sr.status = 'active'
      AND sr.expires_at > v_now
      AND (p_existing_reservation_id IS NULL OR sr.id <> p_existing_reservation_id);

    v_total_left := GREATEST(0, v_size_left - v_reserved_others);
  ELSE
    v_total_left := GREATEST(
      0,
      COALESCE(
        NULLIF(v_row->>'Items_LEFT_in_stock', '')::INTEGER,
        GREATEST(0, COALESCE(NULLIF(v_row->>'Stock', '')::INTEGER, 0) - COALESCE(NULLIF(v_row->>'Items_Sold', '')::INTEGER, 0)),
        0
      )
    );

    SELECT COALESCE(SUM(sr.quantity), 0)
    INTO v_reserved_others
    FROM stock_reservations sr
    WHERE sr.product_id = p_product_id
      AND LOWER(COALESCE(sr.size, '')) = LOWER(p_size)
      AND sr.status = 'active'
      AND sr.expires_at > v_now
      AND (p_existing_reservation_id IS NULL OR sr.id <> p_existing_reservation_id);

    v_total_left := GREATEST(0, v_total_left - v_reserved_others);
  END IF;

  IF v_total_left < v_target_qty THEN
    RETURN QUERY SELECT false, 'Reserved by another shopper. Please reduce quantity.', NULL::UUID, NULL::TIMESTAMPTZ, v_total_left;
    RETURN;
  END IF;

  v_exp := v_now + (LEAST(c_max_ttl, GREATEST(60, COALESCE(p_ttl_seconds, 600))) || ' seconds')::INTERVAL;

  IF p_existing_reservation_id IS NULL THEN
    INSERT INTO stock_reservations (product_id, size, quantity, session_id, status, reserved_at, expires_at)
    VALUES (p_product_id, p_size, p_quantity, p_session_id, 'active', v_now, v_exp)
    RETURNING id INTO v_reservation_id;
  ELSE
    UPDATE stock_reservations sr
    SET quantity = v_target_qty, reserved_at = v_now, expires_at = v_exp, status = 'active',
        released_at = NULL, confirmed_at = NULL, order_id = NULL
    WHERE sr.id = p_existing_reservation_id
      AND sr.session_id = p_session_id
      AND sr.status = 'active'
    RETURNING id INTO v_reservation_id;

    IF v_reservation_id IS NULL THEN
      RETURN QUERY SELECT false, 'Existing reservation is no longer valid.', NULL::UUID, NULL::TIMESTAMPTZ, v_total_left;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT true, 'Reserved successfully.', v_reservation_id, v_exp, GREATEST(0, v_total_left - v_target_qty);
END;
$function$;

CREATE OR REPLACE FUNCTION public.extend_stock_reservation(p_session_id text, p_reservation_id uuid, p_extend_seconds integer DEFAULT 120)
 RETURNS TABLE(ok boolean, message text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_now TIMESTAMP WITH TIME ZONE := NOW();
  v_new_exp TIMESTAMP WITH TIME ZONE;
BEGIN
  -- At most 5 minutes per extension, and a hold never lives past 45 minutes from when it was made.
  v_new_exp := v_now + (LEAST(300, GREATEST(30, COALESCE(p_extend_seconds, 120))) || ' seconds')::INTERVAL;

  UPDATE stock_reservations sr
  SET expires_at = LEAST(v_new_exp, COALESCE(sr.reserved_at, v_now) + INTERVAL '45 minutes'),
      reserved_at = COALESCE(sr.reserved_at, v_now)
  WHERE sr.id = p_reservation_id
    AND sr.session_id = p_session_id
    AND sr.status = 'active'
    AND sr.expires_at >= v_now - INTERVAL '120 seconds'
    AND COALESCE(sr.reserved_at, v_now) + INTERVAL '45 minutes' > v_now
  RETURNING sr.expires_at INTO v_new_exp;

  IF FOUND THEN
    RETURN QUERY SELECT true, 'Reservation extended.', v_new_exp;
  ELSE
    RETURN QUERY SELECT false, 'Reservation cannot be extended.', NULL::TIMESTAMPTZ;
  END IF;
END;
$function$;

-- Shorten any hold that is already longer than the new limits.
UPDATE public.stock_reservations
SET expires_at = LEAST(expires_at, NOW() + INTERVAL '15 minutes')
WHERE status = 'active' AND expires_at > NOW() + INTERVAL '15 minutes';

-- 3) server-side prices and totals ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_order_total(p_order_id text)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_subtotal NUMERIC := 0;
  v_fee NUMERIC := 0;
  v_threshold NUMERIC;
  v_total NUMERIC;
BEGIN
  SELECT COALESCE(SUM(GREATEST(0, COALESCE(oi.quantity, 0)) * GREATEST(0, COALESCE(oi.price, 0))), 0)
  INTO v_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id;

  SELECT GREATEST(0, COALESCE(s.delivery_fee, 0)), s.free_delivery_threshold
  INTO v_fee, v_threshold
  FROM public.store_settings s
  WHERE s.id = 'global';

  v_fee := COALESCE(v_fee, 0);
  IF v_threshold IS NOT NULL AND v_subtotal >= v_threshold THEN
    v_fee := 0;
  END IF;

  v_total := v_subtotal + v_fee;

  UPDATE public.orders
  SET total = v_total, delivery_fee = v_fee
  WHERE id = p_order_id
    AND LOWER(COALESCE(status, 'pending')) = 'pending';

  RETURN v_total;
END;
$function$;
REVOKE ALL ON FUNCTION public.recalculate_order_total(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_order_items_server_price()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_price NUMERIC;
BEGIN
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  SELECT p."Price" INTO v_price
  FROM public.products p
  WHERE p."Product_ID" = NEW.product_id
  LIMIT 1;

  IF v_price IS NULL THEN
    RAISE EXCEPTION 'Product % is not available.', NEW.product_id;
  END IF;

  NEW.price := GREATEST(0, v_price);
  NEW.product_name := LEFT(COALESCE(NULLIF(TRIM(NEW.product_name), ''), NEW.product_id), 200);
  NEW.size := LEFT(COALESCE(NEW.size, ''), 20);
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_order_items_recalculate_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_order_id TEXT;
BEGIN
  IF public.is_admin() THEN
    RETURN NULL;
  END IF;

  FOR v_order_id IN SELECT DISTINCT order_id FROM new_rows LOOP
    PERFORM public.recalculate_order_total(v_order_id);
  END LOOP;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_orders_guest_insert_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_recent_same_phone INTEGER;
  v_recent_all INTEGER;
  v_phone TEXT;
BEGIN
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  -- Totals are set by the database once the order's items are inserted.
  NEW.total := 0;
  NEW.delivery_fee := 0;
  NEW.status := 'pending';
  NEW.date := NOW();

  NEW.customer_name := LEFT(TRIM(COALESCE(NEW.customer_name, '')), 120);
  NEW.customer_email := LOWER(LEFT(TRIM(COALESCE(NEW.customer_email, '')), 254));
  NEW.customer_phone := LEFT(TRIM(COALESCE(NEW.customer_phone, '')), 30);
  NEW.governorate := LEFT(TRIM(COALESCE(NEW.governorate, '')), 80);
  NEW.district := LEFT(TRIM(COALESCE(NEW.district, '')), 80);
  NEW.village := LEFT(TRIM(COALESCE(NEW.village, '')), 120);
  NEW.address_details := LEFT(TRIM(COALESCE(NEW.address_details, '')), 500);

  IF NEW.customer_name = '' OR NEW.customer_phone = '' THEN
    RAISE EXCEPTION 'Name and phone are required.';
  END IF;

  IF NEW.customer_email <> '' AND NEW.customer_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'Email address is not valid.';
  END IF;

  v_phone := regexp_replace(NEW.customer_phone, '[^0-9]', '', 'g');

  SELECT COUNT(*) INTO v_recent_same_phone
  FROM public.orders o
  WHERE o.created_at > NOW() - INTERVAL '1 hour'
    AND regexp_replace(COALESCE(o.customer_phone, ''), '[^0-9]', '', 'g') = v_phone;

  IF v_recent_same_phone >= 3 THEN
    RAISE EXCEPTION 'Too many orders from this phone number. Please try again later.';
  END IF;

  SELECT COUNT(*) INTO v_recent_all
  FROM public.orders o
  WHERE o.created_at > NOW() - INTERVAL '10 minutes';

  IF v_recent_all >= 30 THEN
    RAISE EXCEPTION 'The store is receiving too many orders right now. Please try again in a few minutes.';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_order_items_server_price() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_order_items_recalculate_total() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_orders_guest_insert_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_guest_insert_guard ON public.orders;
CREATE TRIGGER trg_orders_guest_insert_guard
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.trg_orders_guest_insert_guard();

DROP TRIGGER IF EXISTS trg_order_items_server_price ON public.order_items;
CREATE TRIGGER trg_order_items_server_price
  BEFORE INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_order_items_server_price();

DROP TRIGGER IF EXISTS trg_order_items_recalculate_total ON public.order_items;
CREATE TRIGGER trg_order_items_recalculate_total
  AFTER INSERT ON public.order_items
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_order_items_recalculate_total();

-- Guests may only add items to an order that has none committed yet (one checkout insert).
-- (order_accepts_item already ties every line to an active reservation of the same session.)

-- 5) function hygiene ----------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.admin_remove_order_item(text, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_set_order_delivery_fee(text, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.refresh_product_financial_metrics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_remove_order_item(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_order_delivery_fee(text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_product_financial_metrics() TO authenticated;

DROP FUNCTION IF EXISTS public.commit_checkout_reservations(text, integer);

ALTER FUNCTION public.update_updated_at_column() SET search_path = public, pg_temp;
ALTER FUNCTION public.commit_checkout_reservations(text, text, uuid[]) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.trg_refresh_product_financial_metrics() SET search_path = public, pg_temp;
ALTER FUNCTION public.apply_order_dispatch_stock_change() SET search_path = public, pg_temp;
ALTER FUNCTION public.apply_order_cancel_stock_restore() SET search_path = public, pg_temp;
ALTER FUNCTION public.restore_order_line_stock(text, text, integer) SET search_path = public, pg_temp;

-- 6) is_admin: require MFA (aal2) once the admin has a verified factor ----------------
CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users au
    WHERE au.user_id = auth.uid()
  )
  AND (
    COALESCE(auth.jwt()->>'aal', 'aal1') = 'aal2'
    OR NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id = auth.uid() AND f.status = 'verified'
    )
  );
$function$;

COMMIT;
