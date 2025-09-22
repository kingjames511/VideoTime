// VideoTimelineWithProjectPlayback.tsx
import React, { useRef, useState } from "react";
import { scaleLinear } from "@visx/scale";
import { Group } from "@visx/group";
import {
  DndContext,
  useDraggable,
 
} from "@dnd-kit/core";

type Frame = { time: number; src: string };
type Clip = {
  id: string;
  start: number; // project time / source time (we keep them same for now)
  end: number;
  frames: Frame[];
};

const WIDTH = 600;
const HEIGHT = 100;

/* ---------- Draggable & resizable clip (SVG) ---------- */
const DraggableClip = ({
  clip,
  xScale,
  duration,
  height,
  onUpdate,
}: {
  clip: Clip;
  xScale: any;
  duration: number;
  height: number;
  onUpdate: (id: string, newStart: number, newEnd: number) => void;
}) => {
  const x = xScale(clip.start);
  const clipWidth = Math.max(4, xScale(clip.end) - xScale(clip.start));

  // useDraggable provides transform while dragging
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: clip.id,
  });
  const translateX = transform?.x ?? 0;

  // Resize handler (clientX -> time)
  const handleResize = (side: "left" | "right", clientX: number) => {
    const newTime = xScale.invert(clientX);
    if (side === "left") {
      if (newTime < clip.end) onUpdate(clip.id, Math.max(0, newTime), clip.end);
    } else {
      if (newTime > clip.start)
        onUpdate(clip.id, clip.start, Math.min(duration, newTime));
    }
  };

  return (
    <g
      ref={setNodeRef}
      transform={`translate(${translateX},0)`}
      {...listeners}
      {...attributes}
      style={{ cursor: "grab" }}
    >
      {/* Thumbnails inside the clip */}
      {clip.frames.map((frame, i) => {
        const frameWidth = clipWidth / Math.max(1, clip.frames.length);
        return (
          <image
            key={i}
            href={frame.src}
            x={x + i * frameWidth}
            y={0}
            width={frameWidth}
            height={height}
            preserveAspectRatio="xMidYMid slice"
          />
        );
      })}

      {/* Clip border */}
      <rect
        x={x}
        y={0}
        width={clipWidth}
        height={height}
        fill="transparent"
        stroke="rgba(0,123,255,0.9)"
        strokeWidth={2}
      />

      {/* Left resize handle */}
      <rect
        x={x - 4}
        y={0}
        width={8}
        height={height}
        fill="rgba(0,123,255,0.45)"
        style={{ cursor: "ew-resize" }}
        onMouseDown={(e) => {
          e.stopPropagation();
          const move = (ev: MouseEvent) => handleResize("left", ev.clientX);
          const up = () => {
            window.removeEventListener("mousemove", move);
            window.removeEventListener("mouseup", up);
          };
          window.addEventListener("mousemove", move);
          window.addEventListener("mouseup", up);
        }}
      />

      {/* Right resize handle */}
      <rect
        x={x + clipWidth - 4}
        y={0}
        width={8}
        height={height}
        fill="rgba(0,123,255,0.45)"
        style={{ cursor: "ew-resize" }}
        onMouseDown={(e) => {
          e.stopPropagation();
          const move = (ev: MouseEvent) => handleResize("right", ev.clientX);
          const up = () => {
            window.removeEventListener("mousemove", move);
            window.removeEventListener("mouseup", up);
          };
          window.addEventListener("mousemove", move);
          window.addEventListener("mouseup", up);
        }}
      />
    </g>
  );
};

/* ---------- Main component ---------- */
export default function VideoTimelineWithProjectPlayback() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [clips, setClips] = useState<Clip[]>([]);

  // Project playback state:
  const [projectPlaying, setProjectPlaying] = useState(false);
  const [showGapOverlay, setShowGapOverlay] = useState(false);

  /* ---------- frames extraction (canvas method) ---------- */
  const extractFramesWithCanvas = async (file: File, fps = 1) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.src = url;
    video.crossOrigin = "anonymous";
    await new Promise((resolve) => (video.onloadedmetadata = resolve));
    const dur = video.duration;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const frames: Frame[] = [];
    // sample frames (limit)
    const maxFrames = 40;
    const step = Math.max(1 / fps, dur / maxFrames);
    for (let t = 0; t < dur && frames.length < maxFrames; t += step) {
      video.currentTime = t;
      await new Promise((r) => (video.onseeked = r));
      canvas.width = Math.max(80, video.videoWidth / 4);
      canvas.height = Math.max(60, video.videoHeight / 4);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ time: t, src: canvas.toDataURL("image/png") });
    }
    return { frames, duration: dur };
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const { frames, duration } = await extractFramesWithCanvas(file, 1);
    setDuration(duration);
    setVideoUrl(URL.createObjectURL(file));
    // initial single clip across entire source
    setClips([{ id: "clip-0", start: 0, end: duration, frames }]);
    setShowGapOverlay(false);
    setProjectPlaying(false);
  };

  /* ---------- helper: which clip covers time t? ---------- */
  const getClipAtTime = (t: number) => clips.find((c) => t >= c.start && t < c.end) ?? null;

  /* ---------- project playback logic ---------- */
  const playProject = () => {
    if (!videoRef.current) return;
    // find clip that covers currentTime or next clip
    let clip = getClipAtTime(currentTime);
    if (!clip) {
      clip = clips.find((c) => c.start >= currentTime) ?? null;
      if (!clip) return; // nothing to play
      // jump playhead to the next clip start
      videoRef.current.currentTime = clip.start;
      setCurrentTime(clip.start);
    }
    // start playback
    setShowGapOverlay(false);
    setProjectPlaying(true);
    videoRef.current.play().catch(() => {});
  };
  const pauseProject = () => {
    setProjectPlaying(false);
    setShowGapOverlay(false);
    videoRef.current?.pause();
  };

  /* ---------- video timeupdate handler ---------- */
  const onVideoTimeUpdate = () => {
    if (!videoRef.current) return;
    const t = videoRef.current.currentTime;
    setCurrentTime(t);

    if (!projectPlaying) return; // nothing special

    const active = getClipAtTime(t);
    if (!active) {
      // we're in a gap: pause and show overlay
      videoRef.current.pause();
      setShowGapOverlay(true);
      setProjectPlaying(false);
      return;
    }

    // if inside a clip and near the clip end, auto-stop or jump to next clip
    const eps = 0.05;
    if (t >= active.end - eps) {
      // stop playback for now (do not auto-jump). To auto-jump change behavior here.
      videoRef.current.pause();
      setProjectPlaying(false);
      // optionally: find next and jump:
      // const next = clips.find(c => c.start > active.end);
      // if (next) { videoRef.current.currentTime = next.start; videoRef.current.play(); setProjectPlaying(true); }
    }
  };

  /* ---------- Scrubbing / seeking (e.g. from Brush or clicking timeline) ---------- */
  const seekProjectTime = (t: number) => {
    // move playhead to t; if inside a clip we should seek video, otherwise pause & show gap
    setCurrentTime(t);
    const active = getClipAtTime(t);
    if (active) {
      if (videoRef.current) {
        videoRef.current.currentTime = t;
        setShowGapOverlay(false);
      }
    } else {
      // In a gap: pause and show overlay
      if (videoRef.current) {
        videoRef.current.pause();
        setShowGapOverlay(true);
      }
    }
    setProjectPlaying(false); // scrubbing should pause project playback
  };

  /* ---------- drag end: commit clip move (delta.x -> seconds) ---------- */
  const handleDragEnd = (event: any) => {
    const { delta, active } = event;
    const id = active.id as string;
    const clip = clips.find((c) => c.id === id);
    if (!clip) return;

    // convert pixels delta to seconds
    const pixelsPerSecond = duration > 0 ? WIDTH / duration : 100;
    const deltaSeconds = delta.x / pixelsPerSecond;

    const newStart = Math.max(0, clip.start + deltaSeconds);
    const newEnd = Math.min(duration, clip.end + deltaSeconds);

    // update clip and its frames (filter frames by new range)
    setClips((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, start: newStart, end: newEnd, frames: c.frames.filter((f) => f.time >= newStart && f.time <= newEnd) }
          : c
      )
    );
    // after moving, make sure playhead behavior is correct
    const activeAfter = getClipAtTime(currentTime);
    if (!activeAfter) {
      // if the playhead ended up in a gap, pause video
      videoRef.current?.pause();
      setProjectPlaying(false);
      setShowGapOverlay(true);
    }
  };

  /* ---------- clip split (at currentTime) ---------- */
  const handleSplit = () => {
    const t = currentTime;
    setClips((prev) => {
      const out: Clip[] = [];
      prev.forEach((clip) => {
        if (t > clip.start && t < clip.end) {
          const leftFrames = clip.frames.filter((f) => f.time < t);
          const rightFrames = clip.frames.filter((f) => f.time >= t);
          out.push({ id: clip.id + "-L", start: clip.start, end: t, frames: leftFrames });
          out.push({ id: clip.id + "-R", start: t, end: clip.end, frames: rightFrames });
        } else {
          out.push(clip);
        }
      });
      return out;
    });
  };

  /* ---------- update clip (from resize) ---------- */
  const handleUpdateClip = (id: string, newStart: number, newEnd: number) => {
    setClips((prev) =>
      prev.map((clip) =>
        clip.id === id
          ? { ...clip, start: newStart, end: newEnd, frames: clip.frames.filter((f) => f.time >= newStart && f.time <= newEnd) }
          : clip
      )
    );
    // If playhead is now outside any clip, pause and show overlay
    const activeAfter = getClipAtTime(currentTime);
    if (!activeAfter) {
      videoRef.current?.pause();
      setProjectPlaying(false);
      setShowGapOverlay(true);
    }
  };

  /* ---------- scales ---------- */
  const xScale = scaleLinear({ domain: [0, duration || 1], range: [0, WIDTH] });

  return (
    <div style={{ padding: 12, maxWidth: 900 }}>
      <h3>Video Timeline — project playback (clips-aware)</h3>

      <input type="file" accept="video/*" onChange={handleUpload} />

      <div style={{ marginTop: 10 }}>
        {/* NOTE: using our Project Play/Pause controls (not native video controls) */}
        <button onClick={playProject} style={{ marginRight: 8 }}>Play Project</button>
        <button onClick={pauseProject} style={{ marginRight: 8 }}>Pause</button>
        <button onClick={handleSplit}>Split at Playhead</button>
      </div>

      <div style={{ marginTop: 12 }}>
        <div style={{ position: "relative", width: WIDTH }}>
          {/* video preview */}
          <div style={{ position: "relative", width: WIDTH }}>
            <video
              ref={videoRef}
              src={videoUrl ?? undefined}
              width={WIDTH}
              // hide native controls to avoid conflicts with project playback
              controls={false}
              onLoadedMetadata={() => setDuration(videoRef.current?.duration ?? 0)}
              onTimeUpdate={onVideoTimeUpdate}
              style={{ background: "#000" }}
            />
            {/* overlay shown when playhead in gap */}
            {showGapOverlay && (
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  zIndex: 10,
                  width: WIDTH,
                  height: 200, // video height + some safe padding; adjust to your UI
                  background: "#000",
                  color: "#fff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  pointerEvents: "none",
                }}
              >
                <strong>Gap — no clip</strong>
              </div>
            )}
          </div>

          {/* timeline SVG */}
          <DndContext onDragEnd={handleDragEnd}>
            <svg width={WIDTH} height={HEIGHT} style={{ border: "1px solid #ddd", marginTop: 8 }}>
              <Group>
                {/* render clips as groups */}
                {clips.map((clip) => (
                  <DraggableClip
                    key={clip.id}
                    clip={clip}
                    xScale={xScale}
                    duration={duration}
                    height={HEIGHT}
                    onUpdate={handleUpdateClip}
                  />
                ))}

                {/* playhead */}
                <line x1={xScale(currentTime)} x2={xScale(currentTime)} y1={0} y2={HEIGHT} stroke="red" strokeWidth={2} />
              </Group>
            </svg>
          </DndContext>
        </div>
      </div>
    </div>
  );
}
