/** @jsxRuntime automatic */
import type { TransactionalEmail } from "@lares/adapter-kit";
import { Button, emailText, FinePrint, message } from "./email.js";
import { emailCopy, emailCopyAvailable } from "./email-copy/deployment-copy.js";
import { Section, Text } from "./email-kit.js";

// Anyone can submit with any address, so the submitter's copy repeats nothing they typed.
export function pluginSubmissionReceivedEmail(
  email: string,
  locale = "en",
): Promise<TransactionalEmail> {
  const say = emailText(locale);
  return message(email, locale, say("We received your Lares plugin"), () => (
    <>
      <Text>{say("Thanks for submitting a plugin to the Lares marketplace.")}</Text>
      <Text>{say("We review every submission and will email you when it's done.")}</Text>
      <FinePrint>{say("If you did not submit a plugin, ignore this email.")}</FinePrint>
    </>
  ));
}

/** A claim proves the claimant reads mail at the app's domain before anyone reviews it. */
export function integrationClaimConfirmEmail(
  email: string,
  url: string,
  locale = "en",
): Promise<TransactionalEmail> {
  const say = emailText(locale);
  return message(email, locale, say("Confirm your Lares page claim"), () => (
    <>
      <Button href={url}>{say("Confirm claim")}</Button>
      <Text>
        {say("We review every claim once it's confirmed and will email you when it's done.")}
      </Text>
      <FinePrint>
        {say("This link expires in one day. If you did not claim a page, ignore this email.")}
      </FinePrint>
    </>
  ));
}

export function pluginSubmissionAdminEmail(
  to: string,
  submission: {
    name: string;
    source: string | null;
    endpoint?: string | null;
    claim?: string | null;
    email: string;
  },
  reviewUrl: string,
): Promise<TransactionalEmail> {
  return message(
    to,
    "en",
    submission.claim
      ? `New page claim: ${submission.name}`
      : `New plugin submission: ${submission.name}`,
    () => (
      <>
        <Text>
          {submission.name} from {submission.email}
        </Text>
        <Text>{submission.source ?? submission.endpoint ?? submission.claim}</Text>
        <Button href={reviewUrl}>Review</Button>
      </>
    ),
  );
}

export function pluginSubmissionReviewedEmail(
  submission: {
    email: string;
    name: string;
    status: "approved" | "rejected";
    reason: string | null;
    claim?: boolean;
    integrationUrl?: string;
  },
  locale = "en",
): Promise<TransactionalEmail> {
  const say = emailText(locale);
  const approved = submission.status === "approved";
  const name = submission.name;
  const { integrationUrl } = submission;
  if (approved && !submission.claim && integrationUrl && emailCopyAvailable("plugin-approved")) {
    const copy = emailCopy("plugin-approved", locale);
    return message(submission.email, locale, copy("subject", { plugin_name: name }), () => (
      <>
        <Text>{copy("thanks", { plugin_name: name })}</Text>
        <Text>{copy("about")}</Text>
        <Text>{copy("request")}</Text>
        <Text>{copy("placement")}</Text>
        <Text>{copy("promptIntro")}</Text>
        <Section style={{ padding: "0 16px" }}>
          <Text>
            {copy("prompt", {
              plugin_name: name,
              lares_integration_url: integrationUrl,
            })}
          </Text>
        </Section>
      </>
    ));
  }
  return message(
    submission.email,
    locale,
    submission.claim
      ? say("Your Lares page claim: {name}", { name })
      : approved
        ? say("{name} is in the Lares marketplace", { name })
        : say("Your Lares plugin submission: {name}", { name }),
    () => (
      <>
        <Text>
          {submission.claim
            ? approved
              ? say("Your changes to the {name} page are approved.", { name })
              : say("We couldn't approve your changes to the {name} page.", { name })
            : approved
              ? say("{name} is now listed in the Lares plugin marketplace.", { name })
              : say("We couldn't list {name} in the Lares plugin marketplace.", { name })}
        </Text>
        {submission.reason ? <Text>{submission.reason}</Text> : null}
      </>
    ),
  );
}
