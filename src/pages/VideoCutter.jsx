
import { useEffect, useRef, useState } from "react";
import "./VideoCutter.css";
import { getFFmpeg, fetchFile } from "../utils/ffmpeg";

function formatSize(bytes) {
  if (!bytes) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Convert seconds to MM:SS
function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";

  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

// Convert MM:SS into seconds
function parseTime(value) {
  const match = String(value).trim().match(/^(\d+):([0-5]\d)$/);

  if (!match) return NaN;

  const minutes = Number(match[1]);
  const seconds = Number(match[2]);

  return minutes * 60 + seconds;
}

function VideoCutter({ onBack }) {
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const inputUrlRef = useRef(null);
  const outputUrlRef = useRef(null);
  const processingRef = useRef(false);

  const [file, setFile] = useState(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [duration, setDuration] = useState(0);

  const [startTime, setStartTime] = useState("00:00");
  const [endTime, setEndTime] = useState("");

  const [cutting, setCutting] = useState(false);
  const [progress, setProgress] = useState(0);

  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    return () => {
      if (inputUrlRef.current) {
        URL.revokeObjectURL(inputUrlRef.current);
      }

      if (outputUrlRef.current) {
        URL.revokeObjectURL(outputUrlRef.current);
      }
    };
  }, []);

  const clearResult = () => {
    if (outputUrlRef.current) {
      URL.revokeObjectURL(outputUrlRef.current);
      outputUrlRef.current = null;
    }

    setResult(null);
  };

  const handleFile = (selectedFile) => {
    if (!selectedFile) return;

    setError("");
    setMessage("");
    setProgress(0);
    clearResult();

    if (!selectedFile.type.startsWith("video/")) {
      setError("Please select a valid video file.");
      return;
    }

    if (selectedFile.size > 500 * 1024 * 1024) {
      setError("Video size must be below 500 MB.");
      return;
    }

    if (inputUrlRef.current) {
      URL.revokeObjectURL(inputUrlRef.current);
    }

    const url = URL.createObjectURL(selectedFile);

    inputUrlRef.current = url;

    setFile(selectedFile);
    setVideoUrl(url);
    setDuration(0);
    setStartTime("00:00");
    setEndTime("");
  };

  const handleMetadata = () => {
    const video = videoRef.current;

    if (!video || !Number.isFinite(video.duration)) return;

    setDuration(video.duration);
    setEndTime(formatTime(video.duration));
  };

  const previewTime = (value) => {
    const video = videoRef.current;
    const seconds = parseTime(value);

    if (!video || !Number.isFinite(seconds)) {
      setError("Enter a valid time in MM:SS format.");
      return;
    }

    setError("");
    video.currentTime = Math.max(0, Math.min(seconds, duration));
  };

  const removeVideo = () => {
    if (cutting) return;

    if (inputUrlRef.current) {
      URL.revokeObjectURL(inputUrlRef.current);
      inputUrlRef.current = null;
    }

    clearResult();

    setFile(null);
    setVideoUrl("");
    setDuration(0);
    setStartTime("00:00");
    setEndTime("");
    setProgress(0);
    setError("");
    setMessage("");

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const startCutting = async () => {
    if (!file || cutting || processingRef.current) return;

    const start = parseTime(startTime);
    const end = parseTime(endTime);

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end <= start ||
      end > Math.ceil(duration)
    ) {
      setError("Please enter valid start and end times in MM:SS format.");
      return;
    }

    const clampedEnd = Math.min(end, duration);
    const clipDuration = clampedEnd - start;

    if (clipDuration < 0.5) {
      setError("Please select a clip of at least 0.5 seconds.");
      return;
    }

    processingRef.current = true;
    setError("");
    setMessage("Loading browser video engine...");
    setProgress(5);
    clearResult();
    setCutting(true);

    let ffmpeg = null;
    let inputName = "";
    const outputName = `cut-output-${Date.now()}.mp4`;

    try {
      videoRef.current?.pause();

      ffmpeg = await getFFmpeg((percentage) => {
        const mapped = Math.max(15, Math.min(95, Math.round(percentage * 0.8 + 15)));
        setProgress(mapped);
        setMessage("Trimming video...");
      });

      setProgress(10);
      setMessage("Preparing video file...");

      const extension = file.name.match(/\.([a-z0-9]+)$/i)?.[1] || "mp4";
      inputName = `input-cut-${Date.now()}.${extension}`;

      const inputData = await fetchFile(file);
      await ffmpeg.writeFile(inputName, inputData);

      setProgress(15);
      setMessage("Cutting selected clip...");

      const args = [
        "-ss",
        start.toFixed(2),
        "-i",
        inputName,
        "-t",
        clipDuration.toFixed(2),
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-sn",
        "-dn",
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "22",
        "-threads",
        "1",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        "-pix_fmt",
        "yuv420p",
        outputName,
      ];

      const exitCode = await ffmpeg.exec(args);

      if (exitCode !== 0) {
        throw new Error(`Video cutting failed (exit code ${exitCode}).`);
      }

      setProgress(95);
      setMessage("Finalizing MP4 clip...");

      const outputData = await ffmpeg.readFile(outputName);

      if (!outputData || outputData.length === 0) {
        throw new Error("The trimmed video file is empty.");
      }

      const blob = new Blob([outputData], {
        type: "video/mp4",
      });

      const url = URL.createObjectURL(blob);
      outputUrlRef.current = url;

      const originalName = file.name.replace(/\.[^/.]+$/, "");

      setResult({
        url,
        name: `${originalName}_cut.mp4`,
        size: blob.size,
        duration: clipDuration,
      });

      setProgress(100);
      setMessage("Your video clip is ready!");
    } catch (err) {
      console.error("Video cutter error:", err);
      setError(err.message || "Unable to cut this video.");
      setMessage("");
    } finally {
      if (ffmpeg) {
        try {
          if (inputName) await ffmpeg.deleteFile(inputName);
        } catch {
          // Ignore cleanup errors.
        }
        try {
          await ffmpeg.deleteFile(outputName);
        } catch {
          // Ignore cleanup errors.
        }
      }
      processingRef.current = false;
      setCutting(false);
    }
  };

  const downloadVideo = () => {
    if (!result) return;

    const link = document.createElement("a");

    link.href = result.url;
    link.download = result.name;

    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const selectedDuration = Math.max(
    0,
    parseTime(endTime) - parseTime(startTime)
  );

  return (
    <div className="video-cutter-page">
      <div className="video-cutter-container">

        <button
          className="cutter-back-button"
          onClick={onBack}
          disabled={cutting}
        >
          ← Back to Tools
        </button>

        <div className="cutter-heading">
          <div className="cutter-heading-icon">✂️</div>

          <div>
            <h1>Video Cutter</h1>
            <p>Trim and extract video clips directly in your browser.</p>
          </div>
        </div>

        {!file ? (
          <div className="cutter-upload-box">
            <div className="cutter-upload-icon">🎬</div>

            <h2>Upload your video</h2>
            <p>Select a video to start trimming.</p>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              hidden
              onChange={(event) =>
                handleFile(event.target.files?.[0])
              }
            />

            <button
              className="cutter-select-button"
              onClick={() => fileInputRef.current?.click()}
            >
              Select Video
            </button>

            <small>Maximum file size: 500 MB</small>
          </div>
        ) : (
          <div className="cutter-workspace">

            <div className="cutter-preview-card">
              <div className="cutter-preview-video">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  controls
                  playsInline
                  preload="auto"
                  onLoadedMetadata={handleMetadata}
                />
              </div>

              <div className="cutter-file-details">
                <div>
                  <strong>{file.name}</strong>
                  <p>{formatSize(file.size)}</p>
                </div>

                <button
                  className="cutter-remove-button"
                  onClick={removeVideo}
                  disabled={cutting}
                >
                  Remove
                </button>
              </div>

              <div className="cutter-duration">
                <span>Original Duration</span>
                <strong>{formatTime(duration)}</strong>
              </div>
            </div>

            <div className="cutter-settings">
              <h2>Trim Settings</h2>

              <p className="cutter-description">
                Select the start and end points of your video clip.
              </p>

              <div className="cutter-time-fields">
                <div>
                  <label htmlFor="cutter-start">
                    Start Time (MM:SS)
                  </label>

                  <input
                    id="cutter-start"
                    type="text"
                    inputMode="numeric"
                    placeholder="00:00"
                    value={startTime}
                    disabled={cutting}
                    onChange={(event) => {
                      setStartTime(event.target.value);
                      clearResult();
                      setError("");
                    }}
                  />

                  <button
                    className="cutter-preview-button"
                    onClick={() => previewTime(startTime)}
                    disabled={cutting}
                  >
                    Preview Start
                  </button>
                </div>

                <div>
                  <label htmlFor="cutter-end">
                    End Time (MM:SS)
                  </label>

                  <input
                    id="cutter-end"
                    type="text"
                    inputMode="numeric"
                    placeholder="00:00"
                    value={endTime}
                    disabled={cutting}
                    onChange={(event) => {
                      setEndTime(event.target.value);
                      clearResult();
                      setError("");
                    }}
                  />

                  <button
                    className="cutter-preview-button"
                    onClick={() => previewTime(endTime)}
                    disabled={cutting}
                  >
                    Preview End
                  </button>
                </div>
              </div>

              <p className="cutter-description">
                Enter time in minutes:seconds format, for example 01:10.
              </p>

              <div className="cutter-selected-duration">
                <span>Selected Clip Duration</span>

                <strong>
                  {Number.isFinite(selectedDuration)
                    ? formatTime(selectedDuration)
                    : "00:00"}
                </strong>
              </div>

              <button
                className="cutter-start-button"
                onClick={startCutting}
                disabled={cutting || !duration}
              >
                {cutting ? "Cutting Video..." : "Cut Video"}
              </button>
            </div>
          </div>
        )}

        {(cutting || result) && (
          <div className="cutter-progress-card">
            <div className="cutter-progress-heading">
              <strong>
                {result ? "Video Ready" : "Processing Video"}
              </strong>

              <span>{progress}%</span>
            </div>

            <div className="cutter-progress-track">
              <div
                className="cutter-progress-fill"
                style={{ width: `${progress}%` }}
              />
            </div>

            {message && (
              <p className="cutter-message">{message}</p>
            )}
          </div>
        )}

        {error && (
          <div className="cutter-message cutter-error">
            {error}
          </div>
        )}

        {result && (
          <div className="cutter-result">
            <h2>Your video clip is ready!</h2>

            <div className="cutter-result-grid">
              <div>
                <span>Original Size</span>
                <strong>{formatSize(file.size)}</strong>
              </div>

              <div>
                <span>Clip Size</span>
                <strong>{formatSize(result.size)}</strong>
              </div>

              <div>
                <span>Clip Duration</span>
                <strong>{formatTime(result.duration)}</strong>
              </div>
            </div>

            <button
              className="cutter-start-button"
              onClick={downloadVideo}
            >
              Download MP4 Video
            </button>
          </div>
        )}

        <div className="cutter-privacy-note">
          <strong>🔒 Privacy</strong>

          <p>
            Your video is processed locally in your browser.
            It is not uploaded to our server.
          </p>
        </div>

        <p className="cutter-disclaimer">
          Output format: MP4. Processed locally using FFmpeg.
        </p>

      </div>
    </div>
  );
}

export default VideoCutter;
