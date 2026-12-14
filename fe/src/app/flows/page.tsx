import AuthGuard from '@/components/auth/AuthGuard';
import Flows from './Flows';

export const metadata = { robots: { index: false } };

export default function Page() {
  return (
    <AuthGuard>
      <Flows />
    </AuthGuard>
  );
}
