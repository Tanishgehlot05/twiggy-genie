import Link from "next/link";
export function Header({ children }: { children?: React.ReactNode }) {
  return (
    <header className="bar">
      <Link href="/" className="brand">Twiggy Genie</Link>
      <nav><Link href="/lab">Attack lab</Link><Link href="/connect">Connect</Link>{children}</nav>
    </header>
  );
}
