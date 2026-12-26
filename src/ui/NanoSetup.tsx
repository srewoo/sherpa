import { useEffect, useState } from "react";
import { downloadNano, nanoState } from "@/generator/nano.js";
import type { LanguageModelState } from "@/generator/prompt-api.js";

interface Props {
  /** Settings also reports the ready and unsupported states; the panel stays quiet. */
  readonly verbose?: boolean;
}

/**
 * Says why there are search results instead of a written answer, and fixes it
 * when it can. Chrome ships the Prompt API without the model, so on most
 * machines the first run needs a download that only a click can start.
 */
export function NanoSetup({ verbose = false }: Props): JSX.Element | null {
  const [state, setState] = useState<LanguageModelState | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void nanoState().then(setState, () => setState("unavailable"));
  }, []);

  const download = (): void => {
    setError("");
    setProgress(0);
    downloadNano(setProgress)
      .then(nanoState)
      .then(setState)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "The download failed."))
      .finally(() => setProgress(null));
  };

  if (state === null) return null;
  if (progress !== null) {
    return (
      <div className="notice" role="status">
        <span>
          {progress < 1
            ? `Downloading Chrome's on-device model: ${Math.round(progress * 100)}%`
            : "Preparing the model…"}
        </span>
      </div>
    );
  }
  if (state === "downloadable" || state === "downloading") {
    return (
      <div className="notice">
        <span>
          {error ||
            "Sherpa is showing matching pages. To get written answers on this device, Chrome needs to download its model once."}{" "}
          <button className="link-btn" type="button" onClick={download}>
            {error ? "Try again" : state === "downloading" ? "Show progress" : "Download model"}
          </button>
        </span>
      </div>
    );
  }
  if (!verbose) return null;
  return (
    <span className="help" style={{ display: "block" }}>
      {state === "available"
        ? "The on-device model is ready."
        : "This device can't run Chrome's model, so Sherpa shows matching pages. Use your own key for written answers."}
    </span>
  );
}
