import Link from "next/link";
export default function Forbidden() {
  return <main className="grid min-h-screen place-items-center p-6"><div className="card max-w-sm p-6 text-center"><h1 className="text-lg font-semibold">Not allowed</h1><p className="mt-2 text-sm text-snow/70">Your role cannot open this page. Ask your operator admin for access.</p><Link className="btn btn-ink mt-4" href="/login">Back</Link></div></main>;
}
