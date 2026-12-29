import { useEffect, useRef, useState } from 'react';

/** A question asked in the page itself, never in a pop-up. Starts on the button that changes nothing; Escape is that button. */
export function InlineConfirm({ ask, yes, no = 'Keep', onYes, onNo, disabled = false, className = '' }: any) {
  return <div className={`inline-confirm ${className}`} role="group" aria-label={ask}
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onNo(); } }}>
    <span>{ask}</span>
    <span className="inline-confirm-buttons">
      <button type="button" className="clear-btn" autoFocus onClick={onNo}>{no}</button>
      <button type="button" className="clear-btn inline-confirm-yes" disabled={disabled} onClick={onYes}>{yes}</button>
    </span>
  </div>;
}

/** A button that asks in its own place before it acts. when=false acts at once; the other props are the button's. */
export default function ConfirmButton({ ask, yes, no, when = true, onConfirm, disabled, ...button }: any) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  // The button is back: so is the keyboard focus.
  useEffect(() => {
    if (!asking && answered.current) trigger.current?.focus();
    answered.current = asking;
  }, [asking]);
  if (asking) {
    return <InlineConfirm ask={ask} yes={yes} no={no} disabled={disabled} onNo={() => setAsking(false)} onYes={() => { setAsking(false); onConfirm(); }} />;
  }
  return <button type="button" {...button} ref={trigger} disabled={disabled} onClick={() => (when ? setAsking(true) : onConfirm())} />;
}
