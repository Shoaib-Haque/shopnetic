export function NoteArea({
  id,
  value,
  onChange,
  maxLength,
  invalid,
  readOnly,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  invalid: boolean;
  readOnly: boolean;
}) {
  return (
    <textarea
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      maxLength={maxLength}
      rows={3}
      readOnly={readOnly}
      aria-invalid={invalid}
      className="w-full rounded-md border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:text-sm"
    />
  );
}
