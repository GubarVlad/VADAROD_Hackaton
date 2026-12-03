export interface PhoneProfile {
  phoneId: 'phone1' | 'phone2' | 'phone3' | 'phone4';
  label: string;
  clientId: string;
  color: string;
}

export const PHONE_PROFILES: Record<string, PhoneProfile> = {
  phone1: { phoneId: 'phone1', label: 'iPhone 1', clientId: '2000000020', color: '#38bdf8' },
  phone2: { phoneId: 'phone2', label: 'iPhone 2', clientId: '2000000021', color: '#a855f7' },
  phone3: { phoneId: 'phone3', label: 'iPhone 3', clientId: '2000000022', color: '#f59e0b' },
  phone4: { phoneId: 'phone4', label: 'iPhone 4', clientId: '2000000030', color: '#10b981' },
};

export function getActivePhoneProfile(): PhoneProfile | null {
  if (typeof window === 'undefined') return null;
  const demo = Number(new URLSearchParams(window.location.search).get('demo'));
  if (Number.isInteger(demo) && demo >= 1 && demo <= 4) {
    return { ...PHONE_PROFILES[`phone${demo}`], clientId: String(9000 + demo), label: `Телефон ${demo}` };
  }
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0]?.toLowerCase();
  return seg && PHONE_PROFILES[seg] ? PHONE_PROFILES[seg] : null;
}
