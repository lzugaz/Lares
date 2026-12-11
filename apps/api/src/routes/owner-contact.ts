import {
  connectOwnerContact,
  disconnectOwnerContact,
  ownerContactStatus,
  setOwnerContactNotify,
  verifyOwnerContact,
} from "@rakazo/adapters";
import type { RouterContext } from "./context.js";

/** The signed-in user's own phone number and provider account: only they read or change them. */
export function ownerContactRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const contact = { prisma: deps.prisma, secretStore: deps.secrets };
  return {
    ownerContact: {
      status: authed.ownerContact.status.handler(({ context }) =>
        ownerContactStatus(contact, context.actor.userId),
      ),
      connect: authed.ownerContact.connect.handler(({ context, input }) =>
        connectOwnerContact(contact, context.actor, input),
      ),
      verify: authed.ownerContact.verify.handler(({ context, input }) =>
        verifyOwnerContact(contact, context.actor.userId, input.code),
      ),
      setNotify: authed.ownerContact.setNotify.handler(({ context, input }) =>
        setOwnerContactNotify(contact, context.actor.userId, input.channel),
      ),
      disconnect: authed.ownerContact.disconnect.handler(({ context }) =>
        disconnectOwnerContact(contact, context.actor.userId),
      ),
    },
  };
}
