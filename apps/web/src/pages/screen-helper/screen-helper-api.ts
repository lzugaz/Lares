import { t } from "@lingui/core/macro";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import type { ScreenHelperApi } from "./screen-helper-session";

export const screenHelperApi: ScreenHelperApi = {
  run: (input, signal) => rpc.screenHelper.run(input, { signal }),
  answer: (askId, allow) => rpc.screenHelper.answer({ askId, allow }),
  prepare: (input) => rpc.screenHelper.prepare(input),
  errorText: (error) => errorText(error, t`Lares isn't answering. Check that it is running.`),
};
