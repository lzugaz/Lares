import type {
  NtfyCredentials,
  OwnerContactCredentials,
  OwnerContactProvider,
} from "@lares/adapter-kit";

const OWNER_CONTACT_PROVIDERS = ["ntfy", "twilio"] as const;
type OwnerContactProviderId = (typeof OWNER_CONTACT_PROVIDERS)[number];

/** Channels an owner can connect, the free default first, with the names the settings page shows. */
export const OWNER_CONTACT_CATALOG = [
  { id: "ntfy", name: "ntfy" },
  { id: "twilio", name: "Twilio" },
] as const satisfies readonly {
  id: OwnerContactProviderId;
  name: string;
}[];

/** What each provider keeps in the owner's encrypted secret. */
export interface OwnerContactCredentialsById {
  ntfy: NtfyCredentials;
  twilio: OwnerContactCredentials;
}

export function isOwnerContactProviderId(id: string): id is OwnerContactProviderId {
  return (OWNER_CONTACT_PROVIDERS as readonly string[]).includes(id);
}

/** Loads the provider only once an owner has connected it. */
export async function createOwnerContactProvider<Id extends OwnerContactProviderId>(
  id: Id,
  credentials: OwnerContactCredentialsById[Id],
  /** Test seam: replaces the network client. */
  fetchImpl?: typeof fetch,
): Promise<OwnerContactProvider> {
  switch (id as OwnerContactProviderId) {
    case "ntfy": {
      const { NtfyOwnerContact } = await import("./ntfy/ntfy-owner-contact.js");
      return new NtfyOwnerContact(credentials as NtfyCredentials, fetchImpl);
    }
    case "twilio": {
      const { TwilioOwnerContact } = await import("./twilio/twilio-owner-contact.js");
      return new TwilioOwnerContact(credentials as OwnerContactCredentials, fetchImpl);
    }
  }
}
