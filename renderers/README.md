# renderers/

One folder per video type. Each exports a `Renderer`:

```ts
interface Renderer {
  type: VideoType;                            // 'remotion-only' | 'image-voice' | 'character-speaking' | 'cinematic'
  plan(script: Script): RequiredAsset[];      // what the human (or TTS) must supply
  assemble(ctx: AssembleContext): Promise<RenderResult>; // produce mp4(s)
}
```

Planned (see docs/DECISIONS.md for order): `remotion-only` (M5), `image-voice`, `character-speaking`, `cinematic` (M6).
