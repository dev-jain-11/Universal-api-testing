import type { KeyValue } from '../types';

interface Props {
  rows: KeyValue[];
  onChange: (rows: KeyValue[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
}

export function KeyValueEditor({ rows, onChange, keyPlaceholder = 'Key', valuePlaceholder = 'Value' }: Props) {
  const update = (index: number, patch: Partial<KeyValue>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div className="kv">
      {rows.map((row, i) => (
        <div className="kv-row" key={i}>
          <input type="checkbox" checked={row.enabled !== false} onChange={(e) => update(i, { enabled: e.target.checked })} title="Enabled" />
          <input placeholder={keyPlaceholder} value={row.key} onChange={(e) => update(i, { key: e.target.value })} />
          <input placeholder={valuePlaceholder} value={row.value} onChange={(e) => update(i, { value: e.target.value })} />
          <button type="button" className="icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove row">
            ×
          </button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...rows, { key: '', value: '', enabled: true }])}>
        + Add
      </button>
    </div>
  );
}
