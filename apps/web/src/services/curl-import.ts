import type { CurlRequest } from '@uatp/collection-parser/curl';
import type { ManualRequestForm } from './request-form';
import type { RequestEditForm } from './request-editor';

/** Replaces the manual form with the request described by a cURL command. */
export function curlToManualForm(curl: CurlRequest): ManualRequestForm {
  return {
    method: curl.method,
    path: curl.path,
    headers: curl.headers,
    query: curl.query,
    bodyMode: curl.body.mode === 'none' ? 'json' : curl.body.mode,
    body: curl.body.content,
  };
}

/** Applies a cURL command to an imported request; its name and variables are kept. */
export function curlToEditForm(current: RequestEditForm, curl: CurlRequest): RequestEditForm {
  return {
    ...current,
    method: curl.method,
    path: curl.path,
    headers: curl.headers,
    query: curl.query,
    bodyMode: curl.body.mode,
    body: curl.body.content,
  };
}
