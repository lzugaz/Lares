import { LOCAL_OWNER_EMAIL, LOCAL_OWNER_NAME } from "@lares/contracts";
import { accountDisplay } from "@lares/core";
import { useLingui } from "@lingui/react/macro";
import { useLocalOwner } from "./auth-capabilities";

type Account = { name?: string | null; email?: string | null; image?: string | null };

/** `accountDisplay` for a list of people: the address names them, and this computer's owner is "You". */
export function useAccountLabel() {
  const { t } = useLingui();
  return (account: Account) =>
    accountDisplay(account, account.email === LOCAL_OWNER_EMAIL ? t`You` : (account.email ?? ""));
}

/** For a name that arrives without its address: on this computer, the default one means you. */
export function useOwnerName() {
  const { t } = useLingui();
  const localOwner = useLocalOwner();
  return (name: string) => (localOwner && name === LOCAL_OWNER_NAME ? t`You` : name);
}
