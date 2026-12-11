import type { Session } from '../session';

/**
 * The Account page: what any signed-in person manages for themselves. Task 10 adds the rest (watchlist links, password,
 * two-step sign-in, sign out other devices); the picture can only be changed on the website (a TV has no files to pick).
 */
export function AccountPage({ session }: { session: Session }) {
  void session;
  return (
    <div class="account-page">
      <p class="note">Change your picture on the website.</p>
    </div>
  );
}
