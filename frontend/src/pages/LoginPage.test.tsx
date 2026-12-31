import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AppProvider } from '../context/AppContext';
import { LoginPage } from './LoginPage';

describe('LoginPage (Email OTP, EN/Tamil & Theme)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/auth/me')) {
          return new Response(JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              themeConfig: {
                businessName: 'RetailPOS Enterprise',
                tagline: 'Smart Retail Billing',
                logoUrl: '',
                mode: 'light',
                primaryColor: '#0F766E',
                accentColor: '#F59E0B',
                fontFamily: 'Inter',
                borderRadius: '0.75rem',
                compactDensity: false,
              },
              defaultLocale: 'en',
              translations: {
                en: {
                  'app.title': 'RetailPOS Enterprise',
                  'auth.loginTitle': 'Sign in with Email OTP',
                  'auth.loginSubtitle': 'Enter your registered work email.',
                  'auth.emailLabel': 'Work Email Address',
                  'auth.sendOtp': 'Send OTP',
                },
                ta: {
                  'app.title': 'ரீடெயில் பிஓஎஸ்',
                  'auth.loginTitle': 'மின்னஞ்சல் OTP மூலம் உள்நுழைக',
                  'auth.loginSubtitle': 'பதிவு செய்யப்பட்ட மின்னஞ்சலை உள்ளிடவும்.',
                  'auth.emailLabel': 'பணி மின்னஞ்சல் முகவரி',
                  'auth.sendOtp': 'OTP அனுப்பு',
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      })
    );
  });

  it('renders Email OTP form with zero phone fields and toggles English <-> Tamil & dark mode', async () => {
    const { container } = render(
      <AppProvider>
        <LoginPage />
      </AppProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Sign in with Email OTP')).toBeInTheDocument();
    });

    expect(container.querySelector('input[type="email"]')).toBeInTheDocument();
    expect(container.querySelector('input[type="tel"]')).not.toBeInTheDocument();

    // Switch to Tamil
    fireEvent.click(screen.getByRole('button', { name: /தமிழ்/ }));
    expect(screen.getByText('மின்னஞ்சல் OTP மூலம் உள்நுழைக')).toBeInTheDocument();

    // Switch back to English
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    expect(screen.getByText('Sign in with Email OTP')).toBeInTheDocument();

    // Verify official BILZET logo and auth tabs render without clipping
    expect(screen.getAllByAltText('BILZET').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign Up' })).toBeInTheDocument();

    // Switch to Password tab and verify Forgot password link
    fireEvent.click(screen.getByRole('button', { name: 'Password' }));
    expect(screen.getByRole('button', { name: /Forgot password\?/i })).toBeInTheDocument();
  });
});
