import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_STACK, type SceneSpec, type Theme } from '../../remotion/types.ts';

/** Entrance helper: spring from 0→1 starting at `delay` frames. */
function useEnter(delay = 0) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 18, stiffness: 120 } });
}

function useUnit() {
  const { width, height } = useVideoConfig();
  return Math.min(width, height) / 100; // 1 unit = 1% of the short side
}

const Rise: React.FC<{ delay?: number; children: React.ReactNode; style?: React.CSSProperties }> = ({ delay = 0, children, style }) => {
  const p = useEnter(delay);
  return <div style={{ opacity: p, transform: `translateY(${(1 - p) * 40}px)`, ...style }}>{children}</div>;
};

const Frame: React.FC<{ theme: Theme; children: React.ReactNode }> = ({ theme, children }) => {
  const u = useUnit();
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  return (
    <AbsoluteFill
      style={{
        background: theme.background,
        color: theme.foreground,
        fontFamily: FONT_STACK[theme.font],
        padding: `${vertical ? 18 * u : 8 * u}px ${8 * u}px ${vertical ? 40 * u : 18 * u}px`,
        justifyContent: 'center',
        alignItems: 'stretch',
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

const Kinetic: React.FC<{ s: Extract<SceneSpec, { type: 'kinetic' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 * u }}>
      {s.lines.map((line, i) => {
        const hot = s.emphasis && line.toLowerCase().includes(s.emphasis.toLowerCase());
        return (
          <Rise key={i} delay={i * 8}>
            <div style={{ fontSize: (hot ? 13 : 10) * u, fontWeight: 900, lineHeight: 1.05, color: hot ? theme.accent : theme.foreground }}>{line}</div>
          </Rise>
        );
      })}
    </div>
  );
};

const Bullets: React.FC<{ s: Extract<SceneSpec, { type: 'bullets' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  return (
    <div>
      <Rise>
        <div style={{ fontSize: 8 * u, fontWeight: 800, marginBottom: 5 * u }}>{s.title}</div>
      </Rise>
      {s.items.map((item, i) => (
        <Rise key={i} delay={10 + i * 10}>
          <div style={{ display: 'flex', gap: 3 * u, alignItems: 'baseline', fontSize: 6 * u, marginBottom: 3 * u }}>
            <span style={{ color: theme.accent, fontWeight: 900 }}>{String(i + 1).padStart(2, '0')}</span>
            <span>{item}</span>
          </div>
        </Rise>
      ))}
    </div>
  );
};

const BigNumber: React.FC<{ s: Extract<SceneSpec, { type: 'big_number' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  const frame = useCurrentFrame();
  const m = /^([^\d-]*)(-?[\d.,]+)(.*)$/.exec(s.value);
  let shown = s.value;
  if (m) {
    const target = Number(m[2].replace(/,/g, ''));
    const decimals = (m[2].split('.')[1] ?? '').length;
    const v = interpolate(frame, [0, 35], [0, target], { extrapolateRight: 'clamp' });
    shown = `${m[1]}${v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${m[3]}`;
  }
  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 24 * u, fontWeight: 900, color: theme.accent, lineHeight: 1 }}>{shown}</div>
      <Rise delay={15}>
        <div style={{ fontSize: 6.5 * u, marginTop: 4 * u, color: theme.foreground }}>{s.label}</div>
      </Rise>
    </div>
  );
};

const BarChart: React.FC<{ s: Extract<SceneSpec, { type: 'bar_chart' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  const max = Math.max(...s.bars.map((b) => b.value), 1);
  return (
    <div>
      <Rise>
        <div style={{ fontSize: 7 * u, fontWeight: 800, marginBottom: 5 * u }}>{s.title}</div>
      </Rise>
      {s.bars.map((b, i) => (
        <Bar key={i} delay={8 + i * 6} label={b.label} value={b.value} pct={b.value / max} unit={s.unit} theme={theme} u={u} />
      ))}
    </div>
  );
};

const Bar: React.FC<{ delay: number; label: string; value: number; pct: number; unit?: string; theme: Theme; u: number }> = ({ delay, label, value, pct, unit, theme, u }) => {
  const p = useEnter(delay);
  return (
    <div style={{ marginBottom: 3.5 * u }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 4.5 * u, marginBottom: 1 * u }}>
        <span>{label}</span>
        <span style={{ color: theme.accent, fontWeight: 800 }}>
          {Math.round(value * p).toLocaleString('en-US')}
          {unit ?? ''}
        </span>
      </div>
      <div style={{ height: 4 * u, background: theme.muted, borderRadius: u }}>
        <div style={{ width: `${pct * p * 100}%`, height: '100%', background: theme.accent, borderRadius: u }} />
      </div>
    </div>
  );
};

const Code: React.FC<{ s: Extract<SceneSpec, { type: 'code' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  const frame = useCurrentFrame();
  const chars = Math.floor(interpolate(frame, [5, 5 + s.code.length * 0.6], [0, s.code.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  return (
    <div style={{ background: 'rgba(0,0,0,0.45)', borderRadius: 2 * u, padding: 4 * u, border: `2px solid ${theme.muted}` }}>
      <div style={{ fontSize: 3.2 * u, color: theme.accent, marginBottom: 2 * u, fontFamily: FONT_STACK.mono }}>{s.language}</div>
      <pre style={{ margin: 0, fontFamily: FONT_STACK.mono, fontSize: 4.2 * u, lineHeight: 1.45, whiteSpace: 'pre-wrap', color: theme.foreground }}>
        {s.code.slice(0, chars)}
        <span style={{ opacity: frame % 30 < 15 ? 1 : 0, color: theme.accent }}>▍</span>
      </pre>
    </div>
  );
};

const Quote: React.FC<{ s: Extract<SceneSpec, { type: 'quote' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  return (
    <div>
      <div style={{ fontSize: 30 * u, lineHeight: 0.6, color: theme.accent, fontFamily: FONT_STACK.serif }}>“</div>
      <Rise>
        <div style={{ fontSize: 8 * u, fontWeight: 700, lineHeight: 1.2, fontFamily: FONT_STACK.serif }}>{s.text}</div>
      </Rise>
      {s.attribution && (
        <Rise delay={15}>
          <div style={{ fontSize: 4.5 * u, marginTop: 4 * u, color: theme.accent }}>— {s.attribution}</div>
        </Rise>
      )}
    </div>
  );
};

const Flow: React.FC<{ s: Extract<SceneSpec, { type: 'flow' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 * u }}>
      {s.title && (
        <Rise>
          <div style={{ fontSize: 7 * u, fontWeight: 800, marginBottom: 3 * u, textAlign: 'center' }}>{s.title}</div>
        </Rise>
      )}
      {s.steps.map((step, i) => (
        <React.Fragment key={i}>
          {i > 0 && (
            <Rise delay={i * 12 - 4}>
              <div style={{ fontSize: 6 * u, color: theme.accent, lineHeight: 1 }}>↓</div>
            </Rise>
          )}
          <Rise delay={i * 12}>
            <div style={{ border: `3px solid ${theme.accent}`, borderRadius: 2 * u, padding: `${2.5 * u}px ${5 * u}px`, fontSize: 5 * u, fontWeight: 700, textAlign: 'center', minWidth: 50 * u }}>
              {step}
            </div>
          </Rise>
        </React.Fragment>
      ))}
    </div>
  );
};

const Comparison: React.FC<{ s: Extract<SceneSpec, { type: 'comparison' }>; theme: Theme }> = ({ s, theme }) => {
  const u = useUnit();
  const col = (side: { title: string; points: string[] }, delay: number, accent: string) => (
    <Rise delay={delay} style={{ flex: 1 }}>
      <div style={{ borderTop: `${u}px solid ${accent}`, paddingTop: 3 * u }}>
        <div style={{ fontSize: 6 * u, fontWeight: 800, marginBottom: 3 * u, color: accent }}>{side.title}</div>
        {side.points.map((p, i) => (
          <div key={i} style={{ fontSize: 4.3 * u, marginBottom: 2 * u }}>
            • {p}
          </div>
        ))}
      </div>
    </Rise>
  );
  return (
    <div style={{ display: 'flex', gap: 5 * u }}>
      {col(s.left, 0, theme.muted === theme.background ? theme.foreground : theme.foreground)}
      {col(s.right, 12, theme.accent)}
    </div>
  );
};

export const Scene: React.FC<{ spec: SceneSpec; theme: Theme }> = ({ spec, theme }) => {
  const frame = useCurrentFrame();
  const fadeIn = interpolate(frame, [0, 6], [0, 1], { extrapolateRight: 'clamp' });
  let body: React.ReactNode;
  switch (spec.type) {
    case 'kinetic':
      body = <Kinetic s={spec} theme={theme} />;
      break;
    case 'bullets':
      body = <Bullets s={spec} theme={theme} />;
      break;
    case 'big_number':
      body = <BigNumber s={spec} theme={theme} />;
      break;
    case 'bar_chart':
      body = <BarChart s={spec} theme={theme} />;
      break;
    case 'code':
      body = <Code s={spec} theme={theme} />;
      break;
    case 'quote':
      body = <Quote s={spec} theme={theme} />;
      break;
    case 'flow':
      body = <Flow s={spec} theme={theme} />;
      break;
    case 'comparison':
      body = <Comparison s={spec} theme={theme} />;
      break;
  }
  return (
    <AbsoluteFill style={{ opacity: fadeIn }}>
      <Frame theme={theme}>{body}</Frame>
    </AbsoluteFill>
  );
};
