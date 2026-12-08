"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useWallet } from "./wallet";

/** On /wallet, a signed-in visitor goes straight to their own bag. */
export function SignedInBag() {
  const { session } = useWallet();
  const router = useRouter();
  useEffect(() => {
    if (session) router.replace(`/wallet/${session}`);
  }, [session, router]);
  return null;
}
