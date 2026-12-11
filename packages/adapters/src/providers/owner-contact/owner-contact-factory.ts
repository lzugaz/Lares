import type { OwnerContactCredentials, OwnerContactProvider } from "@rakazo/adapter-kit";

const OWNER_CONTACT_PROVIDERS = ["twilio"] as const;
type OwnerContactProviderId = (typeof OWNER_CONTACT_PROVIDERS)[number];

/** Phone providers an owner can connect, with the names the settings page shows. */
export const OWNER_CONTACT_CATALOG = [
  { id: "twilio", name: "Twilio" },
] as const satisfies readonly {
  id: OwnerContactProviderId;
  name: string;
}[];

export function isOwnerContactProviderId(id: string): id is OwnerContactProviderId {
  return (OWNER_CONTACT_PROVIDERS as readonly string[]).includes(id);
}

/** Loads the provider only once an owner has connected it. */
export async function createOwnerContactProvider(
  id: OwnerContactProviderId,
  credentials: OwnerContactCredentials,
): Promise<OwnerContactProvider> {
  switch (id) {
    case "twilio": {
      const { TwilioOwnerContact } = await import("./twilio/twilio-owner-contact.js");
      return new TwilioOwnerContact(credentials);
    }
  }
}
