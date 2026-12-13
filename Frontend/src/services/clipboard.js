import { useEffect, useRef, useState } from "react";

const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No permission, or the page is not served over https
    return false;
  }
};

// [status, copy]: status is "idle", then "copied" or "failed" for two seconds
export const useCopy = () => {
  const [status, setStatus] = useState("idle");
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async (text) => {
    setStatus((await copyText(text)) ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), 2000);
  };

  return [status, copy];
};
