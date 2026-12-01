// Unformatted stand-in while (or if) the markdown renderer is not available
export default function PlainText({ children }) {
  return <p className="nx-msg-plain">{children}</p>;
}
