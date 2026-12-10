import { useState } from 'react';
import type { CurlNotice } from '../hooks/useCurlImport';

interface Props {
  notice: CurlNotice | null;
  onImport: (text: string) => boolean;
  onDismiss: () => void;
}

/** "Import cURL" toggle with a paste box, plus the result notice for any cURL import. */
export function CurlImport({ notice, onImport, onDismiss }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');

  const submit = (value: string) => {
    if (!value.trim()) return;
    if (onImport(value)) {
      setText('');
      setOpen(false);
    }
  };

  return (
    <div className="curl-import">
      {!open && (
        <button type="button" className="link" onClick={() => setOpen(true)}>
          ⇩ Import cURL
        </button>
      )}
      {open && (
        <div className="curl-box">
          <textarea
            className="mono"
            rows={5}
            autoFocus
            value={text}
            placeholder={"Paste a cURL command, e.g.\ncurl 'https://api-dev.example.com/k8s/v1/customer/details?customerId=C-1' -H 'accept: application/json'"}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (/^\s*curl(\.exe)?\s/i.test(pasted)) {
                e.preventDefault();
                submit(pasted);
              }
            }}
          />
          <div className="toolbar">
            <button type="button" className="primary" disabled={!text.trim()} onClick={() => submit(text)}>
              Apply
            </button>
            <button type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <span className="muted small">Tip: you can also paste a cURL command straight into the path field.</span>
          </div>
        </div>
      )}
      {notice && (
        <div className={notice.tone === 'ok' ? 'curl-notice ok' : 'error-box'}>
          <div className="toolbar">
            <span className="grow">{notice.message}</span>
            <button type="button" className="icon" aria-label="Dismiss" onClick={onDismiss}>
              ×
            </button>
          </div>
          {notice.warnings.length > 0 && (
            <ul className="small">
              {notice.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
