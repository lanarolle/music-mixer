(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const audioFiles = $("#audio-files");
  const trackList = $("#track-list");
  const emptyState = $("#empty-state");
  const statusMessage = $("#status-message");
  const tracks = [];
  let audioContext;
  let activeSources = [];
  let playbackTimer;
  let playbackStartedAt = 0;
  let playbackDuration = 0;
  let mixName = "Untitled mix";
  let dragIndex = null;
  let libraryRestorePromise = Promise.resolve();
  let stopPlayback = () => {};

  const audioContextFor = () => {
    if (!audioContext) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error("This browser does not support Web Audio. Try a recent version of Chrome, Firefox, or Safari.");
      audioContext = new Context();
    }
    return audioContext;
  };

  const formatTime = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  };

  const setStatus = (message = "", isError = false) => {
    statusMessage.textContent = message;
    statusMessage.classList.toggle("error", isError);
  };

  const selectedTracks = () => tracks.filter((track) => track.buffer);
  const trimmedDuration = (track) => Math.max(0, track.end - track.start);

  const saveTrack = (track) => {
    if (!window.MixroomStorage) return Promise.reject(new Error("Local library storage is unavailable."));
    return window.MixroomStorage.saveTrack({
      id: track.id,
      name: track.name,
      fileName: track.file.name,
      file: track.file,
      size: track.file.size,
      duration: track.buffer.duration,
      start: track.start,
      end: track.end,
      gain: track.gain,
      order: tracks.indexOf(track),
      createdAt: track.createdAt
    });
  };

  const saveTrackOrder = async () => {
    await Promise.all(selectedTracks().map(saveTrack));
  };

  const getPlan = () => {
    const readyTracks = selectedTracks();
    const fade = Number($("#fade-length").value);
    const plan = [];
    let cursor = 0;
    readyTracks.forEach((track, index) => {
      const duration = trimmedDuration(track);
      if (duration <= 0) return;
      const previous = plan[index - 1];
      const overlap = previous ? Math.min(fade, duration * 0.45, previous.duration * 0.45) : 0;
      const start = previous ? previous.start + previous.duration - overlap : 0;
      plan.push({ track, duration, start, end: start + duration, fadeIn: overlap });
      cursor = start + duration;
    });
    const autoLevel = $("#auto-level").checked;
    const rmsValues = plan.map(({ track }) => track.rms).filter((value) => value > 0);
    const targetRms = rmsValues.length
      ? rmsValues.slice().sort((a, b) => a - b)[Math.floor(rmsValues.length / 2)]
      : 0.15;
    plan.forEach((item, index) => {
      const normalization = autoLevel && item.track.rms > 0
        ? Math.min(2.5, Math.max(0.4, targetRms / item.track.rms))
        : 1;
      item.gain = normalization * item.track.gain;
      item.fadeOut = index < plan.length - 1
        ? Math.min(fade, item.duration * 0.45, plan[index + 1]?.duration * 0.45 || fade)
        : Math.min(1.5, item.duration * 0.45);
    });
    return { plan, duration: cursor };
  };

  const updateSummary = () => {
    const readyCount = selectedTracks().length;
    const { duration } = getPlan();
    $("#track-count").textContent = String(readyCount);
    $("#total-length").textContent = `${formatTime(duration)} total length`;
    $("#play-button").disabled = readyCount === 0;
    $("#export-button").disabled = readyCount === 0;
    $("#clear-button").disabled = tracks.length === 0;
    emptyState.hidden = tracks.length > 0;
  };

  const drawWaveform = (canvas, buffer, start, end) => {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width * devicePixelRatio));
    const height = Math.max(1, Math.floor(rect.height * devicePixelRatio));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, width, height);
    const data = buffer.getChannelData(0);
    const from = Math.floor(start * buffer.sampleRate);
    const to = Math.max(from + 1, Math.floor(end * buffer.sampleRate));
    const step = Math.max(1, Math.floor((to - from) / width));
    const center = height / 2;
    const color = context.createLinearGradient(0, 0, width, 0);
    color.addColorStop(0, "#9574d4");
    color.addColorStop(1, "#72cbb1");
    context.fillStyle = color;
    for (let x = 0; x < width; x++) {
      const left = from + x * step;
      let peak = 0;
      for (let index = left; index < Math.min(to, left + step); index++) {
        peak = Math.max(peak, Math.abs(data[index]));
      }
      const bar = Math.max(2, peak * height * 0.82);
      context.fillRect(x, center - bar / 2, 1, bar);
    }
  };

  const renderTrack = (track, index) => {
    if (!track.element) {
      const row = document.createElement("article");
      row.className = "track-row";
      row.draggable = true;
      row.innerHTML = `
        <span class="track-number"></span>
        <div class="track-main">
          <div class="track-title-line"><span class="track-name"></span><span class="track-duration"></span></div>
          <canvas class="waveform" aria-label="Waveform"></canvas>
          <div class="track-timing">
            <label>In <input class="trim-start" type="number" min="0" step="0.1" aria-label="Trim start in seconds"></label>
            <label>Out <input class="trim-end" type="number" min="0" step="0.1" aria-label="Trim end in seconds"></label>
            <span class="trim-error" aria-live="polite"></span>
          </div>
        </div>
        <div class="track-gain"><label>Track level</label><input class="gain-slider" type="range" min="0" max="1.5" step="0.01" value="1" aria-label="Track volume"><output>100%</output></div>
        <div class="track-controls">
          <button class="icon-button move-up" type="button" aria-label="Move track up" title="Move up">↑</button>
          <button class="icon-button move-down" type="button" aria-label="Move track down" title="Move down">↓</button>
        </div>
        <button class="icon-button remove-button" type="button" aria-label="Remove track" title="Remove track">×</button>`;
      track.element = row;
      row.querySelector(".trim-start").addEventListener("change", (event) => {
        const value = Number(event.currentTarget.value);
        if (!Number.isFinite(value) || value < 0 || value >= track.end) {
          event.currentTarget.value = track.start.toFixed(1);
          setStatus("Trim start must be less than the track's end.", true);
          return;
        }
        track.start = value;
        renderTrack(track, tracks.indexOf(track));
        updateSummary();
        saveTrack(track).catch((error) => setStatus(`Trim updated for this session, but not saved: ${error.message}`, true));
      });
      row.querySelector(".trim-end").addEventListener("change", (event) => {
        const value = Number(event.currentTarget.value);
        if (!Number.isFinite(value) || value <= track.start || value > track.buffer.duration) {
          event.currentTarget.value = track.end.toFixed(1);
          setStatus("Trim end must be after the start and within the track.", true);
          return;
        }
        track.end = value;
        renderTrack(track, tracks.indexOf(track));
        updateSummary();
        saveTrack(track).catch((error) => setStatus(`Trim updated for this session, but not saved: ${error.message}`, true));
      });
      row.querySelector(".gain-slider").addEventListener("input", (event) => {
        track.gain = Number(event.currentTarget.value);
        row.querySelector(".gain-slider + output").value = `${Math.round(track.gain * 100)}%`;
      });
      row.querySelector(".gain-slider").addEventListener("change", () => {
        saveTrack(track).catch((error) => setStatus(`Level updated for this session, but not saved: ${error.message}`, true));
      });
      row.querySelector(".remove-button").addEventListener("click", () => removeTrack(track));
      row.querySelector(".move-up").addEventListener("click", () => moveTrack(track, -1));
      row.querySelector(".move-down").addEventListener("click", () => moveTrack(track, 1));
      row.addEventListener("dragstart", (event) => {
        dragIndex = tracks.indexOf(track);
        row.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        trackList.querySelectorAll(".drag-over").forEach((item) => item.classList.remove("drag-over"));
      });
      row.addEventListener("dragover", (event) => {
        event.preventDefault();
        row.classList.add("drag-over");
      });
      row.addEventListener("dragleave", () => row.classList.remove("drag-over"));
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        row.classList.remove("drag-over");
        const to = tracks.indexOf(track);
        if (dragIndex !== null && dragIndex !== to) reorderTrack(dragIndex, to);
        dragIndex = null;
      });
    }
    const row = track.element;
    row.querySelector(".track-number").textContent = String(index + 1).padStart(2, "0");
    row.querySelector(".track-name").textContent = track.name;
    row.querySelector(".track-duration").textContent = track.buffer ? formatTime(track.buffer.duration) : "Loading…";
    row.querySelector(".move-up").disabled = index === 0;
    row.querySelector(".move-down").disabled = index === tracks.length - 1;
    const timing = row.querySelector(".track-timing");
    const gainControl = row.querySelector(".track-gain");
    if (!track.buffer) {
      timing.hidden = true;
      gainControl.hidden = true;
      row.querySelector(".waveform").hidden = true;
      return;
    }
    timing.hidden = false;
    gainControl.hidden = false;
    row.querySelector(".waveform").hidden = false;
    row.querySelector(".trim-start").value = track.start.toFixed(1);
    row.querySelector(".trim-start").max = Math.max(0, track.end - 0.1);
    row.querySelector(".trim-end").value = track.end.toFixed(1);
    row.querySelector(".trim-end").max = track.buffer.duration.toFixed(1);
    row.querySelector(".gain-slider").value = track.gain;
    row.querySelector(".gain-slider + output").value = `${Math.round(track.gain * 100)}%`;
    drawWaveform(row.querySelector(".waveform"), track.buffer, track.start, track.end);
  };

  const refreshTracks = () => {
    tracks.forEach(renderTrack);
    tracks.forEach((track) => trackList.appendChild(track.element));
    updateSummary();
  };

  const computeRms = (buffer) => {
    const data = buffer.getChannelData(0);
    const sampleStep = Math.max(1, Math.floor(data.length / 250000));
    let sum = 0;
    let count = 0;
    for (let index = 0; index < data.length; index += sampleStep) {
      sum += data[index] * data[index];
      count++;
    }
    return count ? Math.sqrt(sum / count) : 0;
  };

  const addFiles = async (files) => {
    await libraryRestorePromise;
    const candidates = Array.from(files).filter((file) => file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name));
    if (!candidates.length) {
      if (files.length) setStatus("Choose an audio file to add to your mix.", true);
      return;
    }
    if (activeSources.length) stopPlayback();
    setStatus(`Loading ${candidates.length} track${candidates.length === 1 ? "" : "s"}…`);
    let context;
    try {
      context = audioContextFor();
    } catch (error) {
      setStatus(error.message || "Could not load audio in this browser.", true);
      return;
    }
    const failedFiles = [];
    const pending = candidates.map((file) => {
      const track = { id: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`, name: file.name.replace(/\.[^.]+$/, ""), file, buffer: null, start: 0, end: 0, gain: 1, rms: 0, createdAt: Date.now() };
      tracks.push(track);
      renderTrack(track, tracks.indexOf(track));
      return file.arrayBuffer().then((data) => context.decodeAudioData(data)).then(async (buffer) => {
        track.buffer = buffer;
        track.end = buffer.duration;
        track.rms = computeRms(buffer);
        renderTrack(track, tracks.indexOf(track));
        try {
          await saveTrack(track);
        } catch (error) {
          console.error("Could not save track to the local library:", file.name, error);
          failedFiles.push(`${file.name} (not saved: ${error.message})`);
        }
      }).catch((error) => {
        console.error("Could not decode audio file:", file.name, error);
        failedFiles.push(file.name);
        const index = tracks.indexOf(track);
        if (index >= 0) tracks.splice(index, 1);
        track.element?.remove();
        setStatus(`Could not read “${file.name}”. Try another audio format.`, true);
      });
    });
    refreshTracks();
    await Promise.all(pending);
    refreshTracks();
    const unreadableFiles = failedFiles.filter((name) => !name.includes("(not saved:"));
    const unsavedFiles = failedFiles.filter((name) => name.includes("(not saved:"));
    if (unreadableFiles.length) {
      setStatus(`Could not read ${unreadableFiles.map((name) => `“${name}”`).join(", ")}. Try another audio format.`, true);
    } else if (unsavedFiles.length) {
      setStatus(`${selectedTracks().length} tracks ready for this session, but local storage failed for ${unsavedFiles.length} file${unsavedFiles.length === 1 ? "" : "s"}.`, true);
    } else if (selectedTracks().length) {
      setStatus(`${selectedTracks().length} track${selectedTracks().length === 1 ? "" : "s"} ready. Adjust the order or trim, then preview your mix.`);
    }
    updateSummary();
  };

  const restoreLibrary = async () => {
    if (!window.MixroomStorage) {
      setStatus("Local library storage is unavailable. Tracks will only be kept for this session.", true);
      return;
    }
    try {
      const savedTracks = await window.MixroomStorage.getTracks();
      savedTracks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      const failedNames = [];
      for (const saved of savedTracks) {
        const file = saved.file;
        if (!(file instanceof Blob)) {
          failedNames.push(saved.fileName || saved.name || "Unknown track");
          continue;
        }
        const track = {
          id: saved.id,
          name: saved.name,
          file,
          buffer: null,
          start: 0,
          end: 0,
          gain: Number.isFinite(saved.gain) ? saved.gain : 1,
          rms: 0,
          createdAt: saved.createdAt || Date.now()
        };
        tracks.push(track);
        renderTrack(track, tracks.length - 1);
        try {
          const restoredFile = file.name ? file : new File([file], saved.fileName || `${saved.name || "track"}.audio`, { type: file.type || "application/octet-stream" });
          track.file = restoredFile;
          const buffer = await audioContextFor().decodeAudioData(await restoredFile.arrayBuffer());
          track.buffer = buffer;
          track.start = Math.max(0, Math.min(saved.start || 0, Math.max(0, buffer.duration - 0.01)));
          track.end = Math.min(buffer.duration, Math.max(track.start + 0.01, saved.end || buffer.duration));
          track.rms = computeRms(buffer);
          renderTrack(track, tracks.length - 1);
        } catch (error) {
          console.error("Could not restore a saved track:", saved.fileName || saved.name, error);
          failedNames.push(saved.fileName || saved.name || "Unknown track");
          tracks.pop();
          track.element?.remove();
        }
      }
      refreshTracks();
      if (failedNames.length) {
        setStatus(`Some saved tracks could not be opened: ${failedNames.join(", ")}.`, true);
      } else if (savedTracks.length) {
        setStatus(`Restored ${selectedTracks().length} track${selectedTracks().length === 1 ? "" : "s"} from this browser's local library.`);
      }
    } catch (error) {
      console.error("Could not read the local music library:", error);
      setStatus(`Could not open the local music library: ${error.message}`, true);
    }
    updateSummary();
  };

  const removeTrack = (track) => {
    const index = tracks.indexOf(track);
    if (index < 0) return;
    if (activeSources.length) stopPlayback();
    tracks.splice(index, 1);
    track.element?.remove();
    refreshTracks();
    if (!window.MixroomStorage) {
      setStatus("Track removed from this session.");
      return;
    }
    window.MixroomStorage.removeTrack(track.id).then(() => setStatus("Track removed from this device's library.")).catch((error) => {
      setStatus(`Track removed from this session, but not from local storage: ${error.message}`, true);
    });
  };

  const reorderTrack = (from, to) => {
    if (from < 0 || to < 0 || from >= tracks.length || to >= tracks.length) return;
    if (activeSources.length) stopPlayback();
    const [track] = tracks.splice(from, 1);
    tracks.splice(to, 0, track);
    refreshTracks();
    updateSummary();
    saveTrackOrder().then(() => setStatus("Track order saved to this browser's library.")).catch((error) => {
      setStatus(`Track order changed for this session, but not saved: ${error.message}`, true);
    });
  };

  const moveTrack = (track, offset) => {
    const index = tracks.indexOf(track);
    reorderTrack(index, index + offset);
  };

  const encodeWav = (buffer) => {
    const channels = Math.min(2, buffer.numberOfChannels);
    const bytesPerSample = 2;
    const blockAlign = channels * bytesPerSample;
    const dataLength = buffer.length * blockAlign;
    const output = new ArrayBuffer(44 + dataLength);
    const view = new DataView(output);
    const writeString = (offset, value) => {
      for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
    };
    writeString(0, "RIFF");
    view.setUint32(4, 36 + dataLength, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, dataLength, true);
    const channelData = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
    let offset = 44;
    for (let frame = 0; frame < buffer.length; frame++) {
      for (let channel = 0; channel < channels; channel++) {
        const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += bytesPerSample;
      }
    }
    return new Blob([output], { type: "audio/wav" });
  };

  const setEnvelope = (gainNode, item, offset) => {
    const fadeIn = item.fadeIn || Math.min(1.2, item.duration * 0.35);
    const fadeOut = item.fadeOut;
    const start = offset + item.start;
    const end = offset + item.end;
    const fadeOutAt = offset + Math.max(item.start + fadeIn, item.end - fadeOut);
    const curveLength = 128;
    const fadeUp = new Float32Array(curveLength);
    const fadeDown = new Float32Array(curveLength);
    for (let index = 0; index < curveLength; index++) {
      const progress = index / (curveLength - 1);
      fadeUp[index] = item.gain * Math.sin(progress * Math.PI / 2);
      fadeDown[index] = item.gain * Math.cos(progress * Math.PI / 2);
    }
    gainNode.gain.setValueAtTime(0, start);
    if (fadeIn > 0.01) gainNode.gain.setValueCurveAtTime(fadeUp, start, fadeIn);
    else gainNode.gain.setValueAtTime(item.gain, start);
    if (fadeOut > 0.01) gainNode.gain.setValueCurveAtTime(fadeDown, fadeOutAt, Math.min(fadeOut, end - fadeOutAt));
  };

  const schedulePlan = (context, destination, plan, offset = 0) => {
    const sources = [];
    for (const item of plan) {
      const source = context.createBufferSource();
      source.buffer = item.track.buffer;
      const gain = context.createGain();
      setEnvelope(gain, item, offset);
      source.connect(gain);
      gain.connect(destination);
      source.start(offset + item.start, item.track.start, item.duration);
      sources.push(source);
    }
    return sources;
  };

  const renderMix = async (reportProgress = false) => {
    const { plan, duration } = getPlan();
    if (!plan.length || duration <= 0) throw new Error("Add at least one audio track before creating a mix.");
    if (!window.OfflineAudioContext && !window.webkitOfflineAudioContext) throw new Error("This browser cannot render an audio file. Try a recent version of Chrome, Firefox, or Safari.");
    const sourceContext = audioContextFor();
    const channels = Math.min(2, Math.max(...plan.map((item) => item.track.buffer.numberOfChannels)));
    const sampleRate = sourceContext.sampleRate;
    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offline = new OfflineContext(channels, Math.ceil(duration * sampleRate), sampleRate);
    schedulePlan(offline, offline.destination, plan);
    if (reportProgress) setStatus("Rendering your mix…");
    return { buffer: await offline.startRendering(), plan, duration };
  };

  const startPreview = async () => {
    if (activeSources.length) {
      stopPlayback();
      return;
    }
    try {
      const context = audioContextFor();
      await context.resume();
      const { plan, duration } = getPlan();
      if (!plan.length) return;
      playbackDuration = duration;
      playbackStartedAt = context.currentTime;
      activeSources = schedulePlan(context, context.destination, plan, playbackStartedAt + 0.08);
      $("#play-button").innerHTML = '<span class="play-symbol" aria-hidden="true">■</span> Stop preview';
      $("#playback-progress").style.width = "0%";
      setStatus("Previewing your mix…");
      const tick = () => {
        if (!activeSources.length) return;
        const elapsed = Math.max(0, context.currentTime - playbackStartedAt - 0.08);
        $("#playback-progress").style.width = `${Math.min(100, elapsed / playbackDuration * 100)}%`;
        if (elapsed >= playbackDuration) {
          stopPlayback();
          setStatus("Preview finished.");
        } else playbackTimer = window.setTimeout(tick, 100);
      };
      playbackTimer = window.setTimeout(tick, 100);
    } catch (error) {
      setStatus(error.message || "Could not start preview.", true);
    }
  };

  stopPlayback = () => {
    window.clearTimeout(playbackTimer);
    activeSources.forEach((source) => {
      try { source.stop(); } catch { /* The source may have ended naturally. */ }
      source.disconnect();
    });
    activeSources = [];
    $("#play-button").innerHTML = '<span class="play-symbol" aria-hidden="true">▶</span> Preview mix';
    $("#playback-progress").style.width = "0%";
  };

  audioFiles.addEventListener("change", async (event) => {
    const input = event.currentTarget;
    await addFiles(input.files);
    input.value = "";
  });
  $("#play-button").addEventListener("click", startPreview);
  $("#export-button").addEventListener("click", async () => {
    $("#export-button").disabled = true;
    try {
      const { buffer } = await renderMix(true);
      const url = URL.createObjectURL(encodeWav(buffer));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${mixName.trim().replace(/[^\w-]+/g, "-") || "mix"}.wav`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setStatus("Your WAV mix is ready and downloading.");
    } catch (error) {
      console.error("Could not export mix:", error);
      setStatus(error.message || "Could not export your mix.", true);
    } finally {
      updateSummary();
    }
  });
  $("#rename-button").addEventListener("click", () => {
    const name = window.prompt("Name your mix", mixName);
    if (name === null) return;
    mixName = name.trim() || "Untitled mix";
    $("#mix-title").textContent = mixName;
  });
  $("#clear-button").addEventListener("click", async () => {
    stopPlayback();
    tracks.splice(0, tracks.length);
    trackList.querySelectorAll(".track-row").forEach((row) => row.remove());
    refreshTracks();
    try {
      await window.MixroomStorage?.clearTracks();
      setStatus("Mix cleared from this browser's library.");
    } catch (error) {
      setStatus(`Mix cleared for this session, but not from local storage: ${error.message}`, true);
    }
  });
  $("#auto-level").addEventListener("change", updateSummary);
  $("#fade-length").addEventListener("change", updateSummary);

  const dropZone = $("#drop-zone");
  for (const eventName of ["dragenter", "dragover"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add("drag-active");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove("drag-active");
    });
  }
  dropZone.addEventListener("drop", (event) => addFiles(event.dataTransfer.files));

  window.addEventListener("resize", () => {
    selectedTracks().forEach((track) => drawWaveform(track.element.querySelector(".waveform"), track.buffer, track.start, track.end));
  });
  updateSummary();
  libraryRestorePromise = restoreLibrary();
})();
