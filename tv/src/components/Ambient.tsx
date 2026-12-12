import { useEffect, useState } from 'preact/hooks';
import { glowBackground, readColour } from '../ambient';
import type { Rgb } from '../ambient';

/** The page glow behind a screen: soft pools of the artwork's colour (see ambient.ts); plain black until it's known. */
export function Ambient({ src }: { src: string | null | undefined }) {
  const [colour, setColour] = useState<Rgb | null>(null);
  useEffect(() => {
    if (!src) {
      setColour(null);
      return;
    }
    let alive = true;
    readColour(src).then((c) => {
      if (alive) setColour(c);
    });
    return () => {
      alive = false;
    };
  }, [src]);
  return <div class="ambient" style={colour ? { backgroundImage: glowBackground(colour) } : undefined} />;
}
