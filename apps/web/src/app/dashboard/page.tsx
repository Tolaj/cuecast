import { redirect } from 'next/navigation';

/** The dashboard is part of the library now; keep old bookmarks working. */
export default function DashboardPage() {
  redirect('/library');
}
