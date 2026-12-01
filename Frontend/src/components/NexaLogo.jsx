import { useEffect, useState } from "react";
import {
  DEFAULT_LOGO_VARIANT,
  LOGO_CHANGE_EVENT,
  readLogoVariant,
} from "../constants/logoVariants";
import "../styles/logo.css";

// Drawn on an 18 unit grid so every stem lands on whole pixels at 18px
const MARKS = {
  // An N creased down the middle, one tone per side
  prism: (
    <>
      <path d="M2 2H6L9 6.3V11.7L6 7.4V16H2Z" fill="currentColor" />
      <path d="M16 16H12L9 11.7V6.3L12 10.6V2H16Z" fill="var(--accent-text)" />
    </>
  ),
  // One continuous line
  loop: (
    <path
      d="M3 17V6a3 3 0 0 1 6 0v6a3 3 0 0 0 6 0V1"
      stroke="var(--accent-text)"
      strokeWidth="4"
    />
  ),
  // An N cut out of a hexagon
  hex: (
    <path
      fillRule="evenodd"
      d="M9 1L17 5V13L9 17L1 13V5ZM5 5V13H7V8.4L10.8 13H13V5H11V9.6L7.2 5Z"
      fill="var(--accent-text)"
    />
  ),
  // A plain, thin N
  minimal: <path d="M3 2H5.5L13 12.6V2H15V16H12.5L5 5.4V16H3Z" fill="currentColor" />,
};

// Inside a tile the mark takes about two thirds, with whole-pixel margins
const markSize = (size) => {
  const inner = Math.round(size * 0.66);
  return (size - inner) % 2 === 0 ? inner : inner + 1;
};

export default function NexaLogo({
  size = 32,
  showText = false,
  showTile = true,
  className = "",
  variant, // Forces a mark; otherwise the stored choice is used
}) {
  const [storedVariant, setStoredVariant] = useState(readLogoVariant);

  useEffect(() => {
    const update = () => setStoredVariant(readLogoVariant());
    window.addEventListener(LOGO_CHANGE_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(LOGO_CHANGE_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);

  const mark = MARKS[variant || storedVariant] || MARKS[DEFAULT_LOGO_VARIANT];
  const svgSize = showTile ? markSize(size) : size;
  const tileClass = showTile
    ? `nx-logo-mark--tile${size >= 40 ? " nx-logo-mark--large" : ""}`
    : "";

  return (
    <span className={`nx-logo ${className}`}>
      <span className={`nx-logo-mark ${tileClass}`} style={{ width: size, height: size }}>
        <svg
          width={svgSize}
          height={svgSize}
          viewBox="0 0 18 18"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          {mark}
        </svg>
      </span>
      {showText && (
        <span className="nx-logo-text" style={{ fontSize: Math.round(size * 0.62) }}>
          NexaAI
        </span>
      )}
    </span>
  );
}
