"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/** A password field with a show / hide eye. Keeps the field's own name, id and validation; the value stays in the browser. */
export function PasswordInput({ className = "field", ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input {...rest} type={shown ? "text" : "password"} className={`${className} !pr-10`} />
      <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} title={shown ? "Hide password" : "Show password"}
        className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-snow/55 transition-colors hover:bg-snow/10 hover:text-snow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint/60">
        {shown ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
      </button>
    </div>
  );
}
