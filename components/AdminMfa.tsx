import React, { useEffect, useState } from 'react';
import { supabase } from '../services/supabase';

// Admin two-step login (TOTP authenticator app) on top of Supabase Auth MFA.
// The database's is_admin() requires an aal2 session once a verified factor exists
// (migration 025), so this screen is what lets the admin back in after enrolling.

export async function adminNeedsMfaChallenge(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return false;
  return data.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
}

const sanitizeCode = (value: string) => value.replace(/\D/g, '').slice(0, 6);

type ChallengeProps = {
  onVerified: () => void | Promise<void>;
  onCancel: () => void | Promise<void>;
};

export function AdminMfaChallenge({ onVerified, onCancel }: ChallengeProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  const verify = async () => {
    if (!supabase) return;
    setError('');
    if (code.length !== 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setIsVerifying(true);
    try {
      const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
      const factor = factors?.totp?.find((f) => f.status === 'verified');
      if (listError || !factor) {
        setError('No authenticator is set up for this account.');
        return;
      }
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (verifyError) {
        setError('That code did not work. Try the newest code.');
        setCode('');
        return;
      }
      await onVerified();
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <div className="bg-white p-8 rounded-3xl shadow-xl w-full max-w-md border">
        <h2 className="text-xl font-black mb-2 text-center uppercase tracking-widest">Two-Step Check</h2>
        <p className="text-xs text-gray-500 text-center mb-6">Enter the 6-digit code from your authenticator app.</p>
        {error && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-wide">{error}</div>
        )}
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          className="w-full mb-6 p-3 bg-gray-50 rounded-xl border text-center tracking-[0.5em] text-lg font-bold focus:ring-2 focus:ring-orange-500 outline-none"
          value={code}
          onChange={(e) => setCode(sanitizeCode(e.target.value))}
          onKeyDown={(e) => { if (e.key === 'Enter') void verify(); }}
        />
        <button disabled={isVerifying} onClick={() => void verify()} className="w-full bg-black text-white py-4 rounded-xl font-bold hover:bg-orange-600 transition-all uppercase tracking-widest disabled:opacity-50 mb-3">
          {isVerifying ? 'Checking...' : 'Verify'}
        </button>
        <button onClick={() => void onCancel()} className="w-full text-[11px] font-bold uppercase tracking-wide text-gray-500 hover:text-orange-600">
          Cancel and log out
        </button>
      </div>
    </div>
  );
}

type EnrollState =
  | { kind: 'loading' }
  | { kind: 'enrolled' }
  | { kind: 'not-enrolled' }
  | { kind: 'enrolling'; factorId: string; qrCode: string; secret: string };

export function AdminMfaSettings() {
  const [state, setState] = useState<EnrollState>({ kind: 'loading' });
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const refresh = async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.mfa.listFactors();
    const verified = data?.totp?.some((f) => f.status === 'verified');
    setState(verified ? { kind: 'enrolled' } : { kind: 'not-enrolled' });
  };

  useEffect(() => { void refresh(); }, []);

  const startEnroll = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    setIsBusy(true);
    try {
      // Remove half-finished factors from earlier attempts so enroll does not fail on a duplicate name.
      const { data: existing } = await supabase.auth.mfa.listFactors();
      for (const factor of existing?.all || []) {
        if (factor.status !== 'verified') {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'FLEX admin' });
      if (enrollError || !data) {
        setError('Could not start setup. Try again.');
        return;
      }
      setState({ kind: 'enrolling', factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
      setCode('');
    } finally {
      setIsBusy(false);
    }
  };

  const confirmEnroll = async () => {
    if (!supabase || state.kind !== 'enrolling') return;
    setError('');
    if (code.length !== 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setIsBusy(true);
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: state.factorId, code });
      if (verifyError) {
        setError('That code did not work. Try the newest code.');
        setCode('');
        return;
      }
      setMessage('Two-step login is on. From now on the dashboard asks for a code after your password.');
      setState({ kind: 'enrolled' });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="bg-white p-4 rounded-xl border">
      <h3 className="font-black uppercase text-xs tracking-widest mb-2">Two-step login (MFA)</h3>
      {message && <p className="text-[11px] text-green-700 font-bold mb-2">{message}</p>}
      {error && <p className="text-[11px] text-red-700 font-bold mb-2">{error}</p>}
      {state.kind === 'loading' && <p className="text-[11px] text-gray-500">Checking...</p>}
      {state.kind === 'enrolled' && <p className="text-[11px] text-gray-600">On. Your authenticator app is required to open the dashboard.</p>}
      {state.kind === 'not-enrolled' && (
        <>
          <p className="text-[11px] text-gray-600 mb-3">Off. Turn it on so a stolen password is not enough to open the dashboard.</p>
          <button disabled={isBusy} onClick={() => void startEnroll()} className="bg-black text-white px-3 py-2 rounded-xl font-bold uppercase text-[11px] hover:bg-orange-600 disabled:opacity-50">
            Set up authenticator
          </button>
        </>
      )}
      {state.kind === 'enrolling' && (
        <div className="space-y-3">
          <p className="text-[11px] text-gray-600">Scan this with Google Authenticator, Microsoft Authenticator or 1Password, then type the 6-digit code.</p>
          <img src={state.qrCode} alt="Authenticator QR code" className="w-44 h-44 border rounded-lg bg-white" />
          <p className="text-[10px] text-gray-500 break-all">Or enter this key by hand: <span className="font-mono">{state.secret}</span></p>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            className="w-full p-2 bg-gray-50 rounded-xl border text-center tracking-[0.4em] font-bold outline-none focus:ring-2 focus:ring-orange-500"
            value={code}
            onChange={(e) => setCode(sanitizeCode(e.target.value))}
            onKeyDown={(e) => { if (e.key === 'Enter') void confirmEnroll(); }}
          />
          <button disabled={isBusy} onClick={() => void confirmEnroll()} className="bg-black text-white px-3 py-2 rounded-xl font-bold uppercase text-[11px] hover:bg-orange-600 disabled:opacity-50">
            Turn on
          </button>
        </div>
      )}
    </div>
  );
}
