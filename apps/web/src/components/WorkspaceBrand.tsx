/** The same winking Glyph asset and wordmark as the public site. */
export function WorkspaceBrand({ compact = false }: { compact?: boolean }) {
  return (
    <>
      <img src="/brand/cecortex-logo.svg" alt={compact ? "CeCortex" : ""} width={44} height={44} />
      {!compact && (
        <span>
          <b>CE</b>CORTEX<sup>®</sup>
        </span>
      )}
    </>
  );
}
