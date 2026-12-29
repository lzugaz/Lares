// react-email and the React renderer under it, loaded when the first email is written: most
// self-hosted servers send few or none, and every server process would otherwise hold them.
// Build an email's content inside `message()`, which loads these first.
type ReactEmail = typeof import("react-email");

export let Body: ReactEmail["Body"];
export let Container: ReactEmail["Container"];
export let EmailButton: ReactEmail["Button"];
export let Head: ReactEmail["Head"];
export let Hr: ReactEmail["Hr"];
export let Html: ReactEmail["Html"];
export let Img: ReactEmail["Img"];
export let Link: ReactEmail["Link"];
export let render: ReactEmail["render"];
export let Section: ReactEmail["Section"];
export let Text: ReactEmail["Text"];
export let toPlainText: ReactEmail["toPlainText"];

export async function loadEmailKit(): Promise<void> {
  ({
    Body,
    Container,
    Button: EmailButton,
    Head,
    Hr,
    Html,
    Img,
    Link,
    render,
    Section,
    Text,
    toPlainText,
  } = await import("react-email"));
}
