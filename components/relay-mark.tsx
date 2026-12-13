import Link from "next/link";

export function RelayMark() {
  const name = process.env.NEXT_PUBLIC_BRAND_NAME?.trim();
  return <Link className="relay-mark" href="/">
    <svg viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
      <path d="M2 17 12 3h12L14 17zM12 19 22 5h12L24 19z" opacity=".7"/>
      <path d="M3 32 13 18h12L15 32zM16 18l10 14h9L25 18z"/>
    </svg>
    {!name || name === "Margin" ? "Relay" : name}
  </Link>;
}

export function Ribbon() {
  return <svg className="relay-ribbon" viewBox="0 0 600 240" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor">
    {Array.from({length:56}, (_, i) => <path key={i}
      d={`M105 ${220+i*1.45} C300 ${175-i*2.5} 350 ${32+i*4.4} 447 ${116+i*1.75} S536 ${94-i*2.5} 650 ${28+i*3}`} />)}
  </svg>;
}
