import { useCallback, useState, type ClipboardEvent } from 'react';
import { looksLikeCurl, parseCurl, type CurlRequest } from '@uatp/collection-parser/curl';

export interface CurlNotice {
  tone: 'ok' | 'error';
  message: string;
  warnings: string[];
}

/**
 * Parses pasted cURL commands and hands the request to `apply`.
 * `onPaste` can be attached to any input: normal text pastes are left untouched.
 */
export function useCurlImport(baseUrls: readonly string[], apply: (request: CurlRequest) => void) {
  const [notice, setNotice] = useState<CurlNotice | null>(null);

  const importText = useCallback(
    (text: string): boolean => {
      const result = parseCurl(text, { baseUrls });
      if (!result.ok) {
        setNotice({ tone: 'error', message: result.error, warnings: [] });
        return false;
      }
      apply(result.request);
      setNotice({
        tone: 'ok',
        message: `Filled from cURL: ${result.request.method} ${result.request.path}`,
        warnings: result.warnings,
      });
      return true;
    },
    [apply, baseUrls],
  );

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text = event.clipboardData.getData('text');
      if (!looksLikeCurl(text)) return;
      event.preventDefault();
      importText(text);
    },
    [importText],
  );

  return { notice, importText, onPaste, clearNotice: () => setNotice(null) };
}
