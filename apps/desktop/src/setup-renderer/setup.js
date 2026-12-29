(() => {
  const bridge = window.laresSetup;
  document.documentElement.dataset.platform = bridge?.platform ?? "browser";
  const lang = bridge?.locale?.lang ?? "en";
  const messages = bridge?.locale?.messages ?? {};

  /** Core's `translate`, which this plain page cannot import: English-keyed, `{name}` placeholders. */
  function t(message, values) {
    const template = Object.hasOwn(messages, message) ? messages[message] : message;
    if (!values) return template;
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
  }

  /** The page is written in English; it switches to the app's language before it first paints. */
  function translatePage() {
    document.documentElement.lang = lang;
    document.documentElement.dir = bridge?.locale?.dir ?? "ltr";
    document.title = t(document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (text !== "") node.nodeValue = node.nodeValue.replace(text, () => t(text));
    }
    for (const element of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const name of ["title", "aria-label", "placeholder"]) {
        const value = element.getAttribute(name);
        if (value !== null) element.setAttribute(name, t(value));
      }
    }
  }
  translatePage();
  // Too long for one line of HTML, which `translatePage` would need them on.
  document.getElementById("docker-consent-program").textContent = t(
    "Docker Desktop is a separate program from Docker, Inc., with its own terms. It is free for personal use and small companies.",
  );
  document.getElementById("docker-consent-download").textContent = t(
    "The download is about 600 MB. Windows may ask for permission, and you may need to restart your computer.",
  );

  const form = document.getElementById("setup");
  const serverUrl = document.getElementById("server-url");
  const serverHeaders = document.getElementById("server-headers");
  const serverHeadersSection = document.getElementById("server-headers-section");
  const panelNew = document.getElementById("panel-new");
  const panelExisting = document.getElementById("panel-existing");
  const stackSection = document.getElementById("stack");
  const stackPhase = document.getElementById("stack-phase");
  const stackOutput = document.getElementById("stack-output");
  const stackDetail = document.getElementById("stack-detail");
  const stackStall = document.getElementById("stack-stall");
  const stackDetails = document.getElementById("stack-details");
  const stackProgress = document.getElementById("stack-progress");
  const stackProgressFill = document.getElementById("stack-progress-fill");
  const stackHint = document.getElementById("stack-hint");
  const status = document.getElementById("status");
  const checkButton = document.getElementById("check");
  const recheckButton = document.getElementById("recheck");
  const continueButton = document.getElementById("continue");
  const quitButton = document.getElementById("quit");
  const heading = document.getElementById("heading");
  const subheading = document.getElementById("subheading");
  const switchMode = document.getElementById("switch-mode");
  const dockerConsent = document.getElementById("docker-consent");
  const dockerDownload = document.getElementById("docker-download");
  const dockerBack = document.getElementById("docker-back");
  /** Snap installs cannot run the local stack, so there the server address is the only way in. */
  const thisComputerAvailable = bridge?.thisComputer !== false;
  if (!thisComputerAvailable) document.getElementById("mode-existing").checked = true;

  const STACK_POLL_MS = 1000;
  /** How often setup looks for Docker again while it waits for the person to install or open it. */
  const DOCKER_RECHECK_MS = 3000;
  // Linux has Docker Engine and no single installer; macOS and Windows get Docker Desktop.
  const dockerDesktop = bridge?.platform !== "linux";
  const windows = bridge?.platform === "win32";
  const PHASE_LABELS = {
    "checking-docker": t("Getting ready…"),
    preparing: t("Getting ready…"),
    pulling: t("Downloading Lares…"),
    starting: t("Starting Lares…"),
    "waiting-healthy": t("Almost ready…"),
    ready: t("Lares is ready."),
  };
  /** The key the main process gives the model engine's download. */
  const ENGINE_DOWNLOAD = "ollama";
  /** What Lares is doing while it sets up Docker Desktop itself. */
  const DOCKER_SETUP_LABELS = {
    downloading: t("Downloading Docker Desktop…"),
    checking: t("Checking the download…"),
    permission: t("Waiting for Windows to allow it…"),
    installing: t("Installing Docker Desktop. This can take several minutes…"),
  };
  const TERMINAL_PHASES = new Set([
    "idle",
    "docker-missing",
    "docker-not-running",
    "ready",
    "failed",
  ]);
  const PHASE_PROGRESS = {
    "checking-docker": 0.06,
    preparing: 0.12,
    pulling: 0.2,
    starting: 0.82,
    "waiting-healthy": 0.92,
    ready: 1,
  };
  const PULL_SPAN = 0.6;
  /** Docker reports bytes pulled but never a total, so its pulls approach the next phase without reaching it. */
  const PULL_SCALE_BYTES = 1.2e9;

  /** Kept across launches, so a restart for Docker's installer does not return to the start. */
  const STARTED_KEY = "setup-started";
  const firstRunOnMac = bridge?.platform === "darwin";
  let defaultLocalUrl = "";
  /** Bumped on user edits, mode switches, and new async runs; a run left behind is stale. */
  let requestGeneration = 0;
  /** Generation of the check in flight; an edit or mode switch retires it and releases its lock. */
  let activeCheck = 0;
  let showingCheckStatus = false;
  let stackPolling = false;
  let lastStack = null;
  /** Lares already ran on this computer, so this is a start or an update and not a first setup. */
  let returning = false;
  /** Set once a returning start downloads something, and kept until the next attempt. */
  let updating = false;
  let lastProgress = 0;
  let detailsOpen = false;
  /** Set when a failure opened the output; a retry closes it again, a person's own click does not. */
  let detailsOpenedByFailure = false;
  /** Resolves the poll wait early when the main process pushes a new state. */
  let wakePoll = null;
  let dockerRecheckTimer = null;
  /** True from a background look for Docker until it reports something other than its own check. */
  let dockerRechecking = false;
  /** Setting up Docker for the person; `unavailable` where Lares only links to the download. */
  let docker = { phase: "unavailable", message: null, done: 0, total: 0 };
  /** True while the person reads what they are about to agree to. */
  let consenting = false;

  function selectedMode() {
    const checked = form.querySelector('input[name="mode"]:checked');
    return checked === null ? "new" : checked.value;
  }

  function setStatus(message, tone, fromCheck = false) {
    showingCheckStatus = fromCheck;
    status.textContent = message;
    if (tone === undefined) status.removeAttribute("data-tone");
    else status.setAttribute("data-tone", tone);
  }

  function setBusy(busy) {
    checkButton.disabled = busy;
    continueButton.disabled = busy;
  }

  /** A save in flight cannot be cancelled, so the choice it commits must not change under it. */
  function lockChoice(locked) {
    for (const input of form.querySelectorAll('input[name="mode"]')) input.disabled = locked;
    switchMode.disabled = locked;
    serverUrl.disabled = locked;
    serverHeaders.disabled = locked;
  }

  function syncPanels() {
    const mode = selectedMode();
    panelNew.hidden = mode !== "new";
    panelExisting.hidden = mode !== "existing";
    checkButton.hidden = mode !== "existing";
    // Only This computer can be waiting on Docker.
    recheckButton.hidden = true;
    dockerBack.hidden = true;
    consenting = false;
    continueButton.hidden = false;
    if (mode !== "new") continueButton.textContent = t("Continue");
    renderHeading();
    switchMode.hidden = !thisComputerAvailable;
    switchMode.textContent =
      mode === "new" ? t("Connect to a server instead") : t("Use this computer instead");
    setStatus("");
  }

  function renderHeading() {
    if (selectedMode() !== "new") {
      heading.textContent = t("Welcome to Lares");
      subheading.textContent = t("Connect to a server you or your team already run.");
    } else if (!returning) {
      heading.textContent = t("Welcome to Lares");
      subheading.textContent = t("Setting up Lares…");
    } else if (updating) {
      heading.textContent = t("Updating Lares");
      subheading.textContent = t("Your chats and settings stay as they are.");
    } else {
      heading.textContent = t("Welcome back");
      subheading.textContent = t("Starting Lares…");
    }
  }

  function isDockerPhase(phase) {
    return phase === "docker-missing" || phase === "docker-not-running";
  }

  /** Downloads with a known size are measured against it; the rest count only while none has one. */
  function downloadProgress(stack) {
    const totals = stack.layerTotals ?? {};
    let done = 0;
    let unsized = 0;
    for (const [name, bytes] of Object.entries(stack.layerBytes ?? {})) {
      // Once the engine is downloaded, the bar measures what comes next.
      if (name === ENGINE_DOWNLOAD && bytes >= totals[name]) continue;
      if (name in totals) done += bytes;
      else unsized += bytes;
    }
    const total = Object.values(totals).reduce((sum, size) => sum + size, 0);
    return { done, total, unsized };
  }

  const wholeSize = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
  const gigabytes = new Intl.NumberFormat(lang, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  function formatBytes(bytes) {
    if (bytes >= 1e9) return `${gigabytes.format(bytes / 1e9)} GB`;
    if (bytes >= 1e6) return `${wholeSize.format(bytes / 1e6)} MB`;
    if (bytes >= 1e3) return `${wholeSize.format(bytes / 1e3)} kB`;
    return `${wholeSize.format(bytes)} B`;
  }

  function progressFor(stack) {
    const base = PHASE_PROGRESS[stack.phase] ?? 0;
    if (stack.phase !== "pulling") return base;
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0) return base + PULL_SPAN * Math.min(1, done / total);
    return base + PULL_SPAN * (1 - Math.exp(-unsized / PULL_SCALE_BYTES));
  }

  function renderProgress(stack) {
    const running = stack.phase in PHASE_PROGRESS;
    stackProgress.hidden = !running;
    if (!running) {
      lastProgress = 0;
      stackProgressFill.style.width = "0%";
      return;
    }
    // A retry restarts at its phase, and a download whose size arrives late grows the total, so
    // measured bytes are shown as they are; otherwise the bar only ever moves forward.
    const exact =
      stack.phase === "checking-docker" ||
      (stack.phase === "pulling" && downloadProgress(stack).total > 0);
    lastProgress = exact ? progressFor(stack) : Math.max(lastProgress, progressFor(stack));
    const percent = (lastProgress * 100).toFixed(1);
    stackProgressFill.style.width = `${percent}%`;
    stackProgress.setAttribute("aria-valuenow", percent);
  }

  function downloadDetail(stack) {
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0)
      return t("{done} of {total}", { done: formatBytes(done), total: formatBytes(total) });
    return unsized > 0 ? t("{size} downloaded", { size: formatBytes(unsized) }) : "";
  }

  function renderDetails(stack) {
    stackDetail.textContent = stack.phase === "pulling" ? downloadDetail(stack) : "";

    // A new attempt clears the output, so drop an expansion the person did not ask for.
    if (stack.phase === "checking-docker" && detailsOpenedByFailure) {
      detailsOpen = false;
      detailsOpenedByFailure = false;
    }
    const hasOutput = stack.output.length > 0;
    // A failure asks the person to read the output, so open it for them.
    if (stack.phase === "failed" && hasOutput && !detailsOpen) {
      detailsOpen = true;
      detailsOpenedByFailure = true;
    }
    stackDetails.hidden = !hasOutput;
    stackDetails.setAttribute("aria-expanded", String(detailsOpen && hasOutput));
    stackOutput.hidden = !(detailsOpen && hasOutput);
    if (!stackOutput.hidden) {
      stackOutput.textContent = stack.output.join("\n");
      stackOutput.scrollTop = stackOutput.scrollHeight;
    }
  }

  function renderStack(stack) {
    const { phase } = stack;
    // A background re-check for Docker would flash "Getting ready…"; keep the waiting view until it
    // either finds Docker (and moves on) or settles back on a Docker phase.
    if (phase === "checking-docker" && dockerRechecking && !stack.message) return;
    dockerRechecking = false;
    lastStack = stack;
    if (phase === "checking-docker") updating = false;
    if (phase === "pulling" && returning) updating = true;
    renderHeading();
    // Moving to another server is not a choice to offer halfway through a start or an update.
    if (thisComputerAvailable) switchMode.hidden = returning && phase in PHASE_PROGRESS;
    stackSection.hidden = phase === "idle";
    // Nothing to press while Lares sets itself up; the button returns for a step the person takes.
    continueButton.hidden = phase in PHASE_PROGRESS;
    // Where the main button does something else, looking again has a button of its own.
    recheckButton.hidden = !(phase === "docker-missing" || (windows && isDockerPhase(phase)));
    if (phase === "idle") {
      continueButton.textContent = t("Continue");
      return;
    }
    const waitingForDocker = isDockerPhase(phase);
    const engineDownloading =
      phase === "pulling" &&
      ENGINE_DOWNLOAD in (stack.layerTotals ?? {}) &&
      (stack.layerBytes?.[ENGINE_DOWNLOAD] ?? 0) < stack.layerTotals[ENGINE_DOWNLOAD];
    stackPhase.textContent =
      // A check with something to say is restarting Docker.
      (waitingForDocker || phase === "failed" || (phase === "checking-docker" && stack.message)
        ? stack.message
        : engineDownloading
          ? t("Downloading the model engine…")
          : phase === "pulling" && updating
            ? t("Downloading the update…")
            : PHASE_LABELS[phase]) ?? "";
    // Waiting for Docker is a step the person takes, not an error.
    if (phase === "failed") stackPhase.setAttribute("data-tone", "error");
    else if (phase === "ready") stackPhase.setAttribute("data-tone", "ok");
    else stackPhase.removeAttribute("data-tone");

    renderProgress(stack);
    renderDetails(stack);
    stackStall.textContent = stack.stallHint ?? "";
    stackStall.hidden = !stack.stallHint;
    renderDockerHelp(phase);

    if (phase === "docker-missing")
      continueButton.textContent = dockerDesktop
        ? t("Download Docker Desktop")
        : t("Install Docker");
    else if (phase === "docker-not-running")
      continueButton.textContent = windows ? t("Open Docker Desktop") : t("Check again");
    else if (phase === "failed") continueButton.textContent = t("Retry");
    else continueButton.textContent = t("Continue");
    // A Docker that is already open is waited for, or restarted; it is never opened again.
    if (stack.dockerDesktop === "stuck") continueButton.textContent = t("Restart Docker");
    else if (phase === "docker-not-running" && stack.dockerDesktop === "starting")
      continueButton.hidden = true;
    setBusy(!TERMINAL_PHASES.has(phase));
    renderDockerSetup(phase);
    if (waitingForDocker) scheduleDockerRecheck();
  }

  function settingUpDocker() {
    return Object.hasOwn(DOCKER_SETUP_LABELS, docker.phase);
  }

  /** Lays what Lares is doing about Docker over the view of a stack still waiting for it. */
  function renderDockerSetup(phase) {
    const busy = settingUpDocker();
    const restart = docker.phase === "restart" && isDockerPhase(phase);
    const failed = docker.phase === "failed" && phase === "docker-missing";
    const offer = !busy && !restart && docker.phase !== "unavailable" && phase === "docker-missing";
    if (!offer) consenting = false;
    const cancellable = docker.phase === "downloading" || docker.phase === "checking";
    dockerConsent.hidden = !consenting;
    dockerDownload.hidden = !offer || consenting;
    dockerBack.hidden = !consenting && !cancellable;
    dockerBack.textContent = busy ? t("Cancel") : t("Not now");

    if (offer) {
      continueButton.textContent = consenting
        ? t("Download and install")
        : t("Set up Docker for me");
      recheckButton.hidden = consenting;
      stackHint.hidden = consenting;
      stackHint.textContent = t("Lares can set up Docker Desktop, a free app it needs, for you.");
    }
    if (restart || failed) {
      stackPhase.textContent = docker.message;
      if (failed) stackPhase.setAttribute("data-tone", "error");
    }
    if (restart) continueButton.hidden = true;
    // The one sentence about what happened stands alone.
    if (restart || failed) stackHint.hidden = true;
    if (docker.phase === "installed" && phase === "docker-not-running") {
      stackHint.hidden = false;
      stackHint.textContent = t("Docker asks you to accept its terms in its own window.");
    }
    if (!busy) return;
    stackPhase.textContent = DOCKER_SETUP_LABELS[docker.phase];
    stackPhase.removeAttribute("data-tone");
    continueButton.hidden = true;
    recheckButton.hidden = true;
    stackHint.hidden = true;
    switchMode.hidden = true;
    const { done, total } = docker;
    stackProgress.hidden = total === 0;
    if (total === 0) return;
    const percent = ((done / total) * 100).toFixed(1);
    stackProgressFill.style.width = `${percent}%`;
    stackProgress.setAttribute("aria-valuenow", percent);
    stackDetail.textContent = t("{done} of {total}", {
      done: formatBytes(done),
      total: formatBytes(total),
    });
  }

  function onDockerSetup(next) {
    const before = docker.phase;
    docker = next;
    // Docker is on disk now, so setup goes on: it finds Docker, opens it and starts Lares.
    if (next.phase === "installed" && before !== "installed" && selectedMode() === "new") {
      dockerRechecking = false;
      void runStack();
    } else if (selectedMode() === "new" && lastStack !== null) {
      renderStack(lastStack);
    }
  }

  function renderDockerHelp(phase) {
    stackHint.hidden = phase !== "docker-missing";
    stackHint.textContent = dockerDesktop
      ? t(
          "Your computer needs a free app called Docker Desktop to run Lares. Download it, install it and open it once. Lares carries on by itself.",
        )
      : t("Install Docker Engine and start it.");
    // Lares only sees an install in an unusual folder after it is opened again.
    if (windows)
      stackHint.textContent += ` ${t("If the installer asks you to restart, restart your computer, then open Lares again.")}`;
  }

  /** Looks for Docker again on a timer, so installing or opening it is all the person has to do. */
  function scheduleDockerRecheck() {
    if (dockerRecheckTimer !== null) return;
    dockerRecheckTimer = setTimeout(() => {
      dockerRecheckTimer = null;
      if (selectedMode() !== "new" || !isDockerPhase(lastStack?.phase)) return;
      // A look now would open Docker while it is being installed, or before the restart it needs.
      if (settingUpDocker() || docker.phase === "restart") return;
      dockerRechecking = true;
      // Rendering the settled phase schedules the next look while Docker is still unavailable;
      // a look whose start or state read failed schedules its own, so polling never just stops.
      bridge.stack
        .start()
        .then(() => followStack())
        .catch(() => undefined)
        .finally(() => {
          if (stackPolling || selectedMode() !== "new" || !isDockerPhase(lastStack?.phase)) return;
          dockerRechecking = false;
          scheduleDockerRecheck();
        });
    }, DOCKER_RECHECK_MS);
  }

  /** One "Name: value" per line; null when a line has no name. The main process validates the rest. */
  function readHeaders() {
    const headers = {};
    for (const line of serverHeaders.value.split("\n")) {
      if (line.trim() === "") continue;
      const colon = line.indexOf(":");
      if (colon <= 0) return null;
      headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
    return headers;
  }

  async function save(mode, url, headers) {
    const generation = ++requestGeneration;
    // Locking the address blurs it; a failed save hands focus back so Enter can retry.
    const focused = document.activeElement;
    setBusy(true);
    lockChoice(true);
    setStatus(t("Connecting…"));
    try {
      const saved = await bridge.save({ mode, serverUrl: url, ...(headers ? { headers } : {}) });
      if (!saved.ok) setStatus(saved.error ?? t("Could not save that address."), "error");
    } catch {
      setStatus(t("Could not save that address. Try again."), "error");
    } finally {
      lockChoice(false);
      if (focused instanceof HTMLElement && document.activeElement === document.body)
        focused.focus();
      // A newer run may own the controls by now; only their owner unlocks them.
      if (generation === requestGeneration) setBusy(false);
    }
  }

  /** Wakes on the next pushed state, and on the timer if a push is ever missed. */
  function waitForStackChange() {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (wakePoll === finish) wakePoll = null;
        resolve();
      };
      wakePoll = finish;
      setTimeout(finish, STACK_POLL_MS);
    });
  }

  /**
   * Follows a start already in flight until it settles. Leaving "This computer"
   * ends the follow so the stack becoming ready never saves over that choice.
   */
  async function followStack() {
    if (stackPolling) return;
    stackPolling = true;
    try {
      while (true) {
        const stack = await bridge.stack.state();
        if (stack === null) throw new Error("Setup is not active");
        // Checked after the await: a mode change during it hands the form to the change
        // handler, and a save it started must stay busy and must not be re-rendered over.
        if (selectedMode() !== "new") return;
        renderStack(stack);
        if (TERMINAL_PHASES.has(stack.phase)) {
          if (stack.phase === "ready" && selectedMode() === "new") {
            const current = await bridge.state();
            if (selectedMode() !== "new") return;
            defaultLocalUrl = current.defaultLocalUrl;
            await save("new", defaultLocalUrl);
          }
          return;
        }
        await waitForStackChange();
      }
    } catch {
      // Only report a follow the person still sees; leaving "new" already handed the form back.
      if (selectedMode() === "new") {
        setStatus(t("Could not follow the local stack. Try again."), "error");
        setBusy(false);
      }
    } finally {
      stackPolling = false;
    }
  }

  async function runStack({ restartDocker = false } = {}) {
    const generation = ++requestGeneration;
    localStorage.setItem(STARTED_KEY, "1");
    setStatus("");
    setBusy(true);
    try {
      // A queued start still reads `idle`; leave the panel as it is and let the follow render it.
      const started = restartDocker
        ? await bridge.stack.restartDocker()
        : await bridge.stack.start();
      // The person left "This computer" mid-start; the next pushed state re-attaches the follow.
      if (generation !== requestGeneration) return;
      if (started !== null && started.phase !== "idle") renderStack(started);
    } catch {
      if (generation === requestGeneration) {
        setStatus(t("Could not start the local stack. Try again."), "error");
        setBusy(false);
      }
      return;
    }
    await followStack();
  }

  function setCheckStatus(message, tone) {
    setStatus(message, tone, true);
  }

  async function check() {
    const value = serverUrl.value;
    if (value.trim() === "") {
      setCheckStatus(t("Enter a server address first."), "error");
      return null;
    }
    const headers = readHeaders();
    if (headers === null) {
      setCheckStatus(t("Invalid custom headers"), "error");
      return null;
    }

    const generation = ++requestGeneration;
    activeCheck = generation;
    setBusy(true);
    setCheckStatus(t("Checking…"));
    try {
      const result = await bridge.test(value, headers);
      // The address or the mode changed under the test, so its result speaks for neither.
      if (generation !== requestGeneration) return result;
      if (result.ok) {
        serverUrl.value = result.url;
        setCheckStatus(t("Lares answered at {url}.", { url: result.url }), "ok");
      } else {
        setCheckStatus(result.error ?? t("Could not reach that address."), "error");
      }
      return result;
    } catch {
      if (generation === requestGeneration) {
        setCheckStatus(t("Could not run the connection check. Try again."), "error");
      }
      return null;
    } finally {
      if (activeCheck === generation) activeCheck = 0;
      // Only the run that still owns the controls may unlock them.
      if (generation === requestGeneration) setBusy(false);
    }
  }

  form.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.name === "mode") {
      requestGeneration++;
      if (selectedMode() === "existing") localStorage.removeItem(STARTED_KEY);
      // The interrupted check completes stale and stays silent, so retire its lock here.
      const interruptedCheck = activeCheck !== 0;
      activeCheck = 0;
      syncPanels();
      // Unlock immediately when nothing on this mode owns the controls; followStack exits on its
      // next poll.
      if (selectedMode() !== "new" || interruptedCheck) setBusy(false);
      // Coming back to a stack still waiting for Docker resumes the look for it. Any other stack
      // waits for Continue, which follows it again and saves it once it is ready.
      if (selectedMode() === "new" && lastStack !== null && isDockerPhase(lastStack.phase)) {
        renderStack(lastStack);
      }
    }
  });

  function retireCheck() {
    // A check result (including a completed result) describes the previous inputs.
    if (showingCheckStatus) setStatus("");
    // Retire a pending check without unlocking controls held by a different operation.
    if (activeCheck === 0) return;
    requestGeneration++;
    activeCheck = 0;
    setBusy(false);
  }
  serverUrl.addEventListener("input", retireCheck);
  serverHeaders.addEventListener("input", retireCheck);

  checkButton.addEventListener("click", () => {
    void check();
  });

  recheckButton.addEventListener("click", () => {
    // Asked for by the person, so this look shows that it is working.
    dockerRechecking = false;
    void runStack();
  });

  dockerBack.addEventListener("click", () => {
    if (settingUpDocker()) {
      void bridge.docker.cancel();
      return;
    }
    consenting = false;
    renderStack(lastStack);
  });
  dockerDownload.addEventListener("click", () => void bridge.openLink("docker-download"));
  document
    .getElementById("docker-terms")
    .addEventListener("click", () => void bridge.openLink("docker-terms"));

  stackDetails.addEventListener("click", () => {
    detailsOpen = !detailsOpen;
    detailsOpenedByFailure = false;
    if (lastStack !== null) renderDetails(lastStack);
  });

  switchMode.addEventListener("click", () => {
    const next = document.getElementById(selectedMode() === "new" ? "mode-existing" : "mode-new");
    next.checked = true;
    next.dispatchEvent(new Event("change", { bubbles: true }));
  });

  quitButton.addEventListener("click", () => {
    if (bridge === undefined) {
      window.close();
      return;
    }
    void bridge.quit();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const mode = selectedMode();
    // Without Docker the main button sets it up, after one screen that says what that means; where
    // Lares cannot, it is the download. Setup keeps looking for Docker meanwhile.
    if (mode === "new" && lastStack?.phase === "docker-missing") {
      if (docker.phase === "unavailable") void bridge.openLink("docker-download");
      else if (consenting) {
        consenting = false;
        void bridge.docker.start().then(onDockerSetup);
      } else {
        consenting = true;
        renderStack(lastStack);
      }
    } else if (mode === "new" && lastStack?.dockerDesktop === "stuck") {
      dockerRechecking = false;
      void runStack({ restartDocker: true });
    } else if (mode === "new" && windows && lastStack?.phase === "docker-not-running")
      // The background look picks Docker up once it answers.
      void bridge.openLink("docker-open");
    else if (mode === "new") void runStack();
    else {
      const headers = readHeaders();
      if (headers === null) setStatus(t("Invalid custom headers"), "error");
      else void save("existing", serverUrl.value, headers);
    }
  });

  /** Pushed state keeps progress moving even when the OS throttles this window's timers. */
  function watchStack() {
    bridge.stack.onChange(() => {
      wakePoll?.();
      // A follow that ended on an error restarts here instead of leaving the panel frozen;
      // hold the controls until it has rendered the state it is restarting on.
      if (!stackPolling && selectedMode() === "new") {
        // A background look for Docker keeps the download button usable.
        if (!dockerRechecking) setBusy(true);
        void followStack();
      }
    });
  }

  async function init() {
    if (bridge === undefined) {
      setStatus(t("Setup bridge unavailable."), "error");
      setBusy(true);
      return;
    }

    watchStack();
    bridge.docker.onChange(onDockerSetup);
    // Continue needs any saved choice before it can submit.
    setBusy(true);
    try {
      const state = await bridge.state();
      if (state === null) throw new Error("Setup is not active");
      defaultLocalUrl = state.defaultLocalUrl;
      returning = state.saved?.mode === "new";
      if (state.saved !== null) {
        const mode = state.saved.mode;
        const modeInput = document.querySelector(`input[name="mode"][value="${mode}"]`);
        if (modeInput !== null) modeInput.checked = true;
        if (mode === "existing") serverUrl.value = state.saved.serverUrl;
        if (mode === "existing" && state.saved.headers) {
          serverHeaders.value = Object.entries(state.saved.headers)
            .map(([name, value]) => `${name}: ${value}`)
            .join("\n");
          serverHeadersSection.open = true;
        }
      }
      // A relaunch with the stack down starts it before this window opens; show that
      // attempt instead of the saved mode, and follow it while it is still running.
      docker = (await bridge.docker.state()) ?? docker;
      const stack = await bridge.stack.state();
      const attached = stack !== null && stack.phase !== "idle";
      if (attached) document.getElementById("mode-new").checked = true;
      syncPanels();
      setBusy(false);
      if (state.error) setStatus(state.error, "error");
      if (attached) {
        renderStack(stack);
        if (!TERMINAL_PHASES.has(stack.phase)) void followStack();
      } else if (selectedMode() === "existing") {
        serverUrl.focus();
      } else if (
        (firstRunOnMac || localStorage.getItem(STARTED_KEY) !== null) &&
        state.saved === null &&
        !state.error
      ) {
        // A first launch on a Mac has no choice to make, and setup left partway carries on.
        void runStack();
      } else {
        continueButton.focus();
      }
    } catch {
      setStatus(t("Setup could not start. Quit Lares and try again."), "error");
      setBusy(true);
    }
  }

  void init();
})();
