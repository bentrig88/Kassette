# Kassette: Mixtape Filters Audit (2026-11-27)

Read-only audit of the whole Mixtape Filters pipeline: feature extraction, caching, normalization, sorting/filtering, the sliders, and analysis scheduling. Every finding has a file:line reference, the evidence behind it, a proposed change, and what the change costs (in particular whether it needs a feature-cache version bump, which means re-analysing the whole library). **No product code was changed by the audit itself.**

**Status (2026-11-28):** Batches 1–3 (plus the free-tempo flag for beatless previews) are merged into `main` (5a91c69). Batch 4 is built on branch `mixtape-batch4`, pending a live check: K2 (records carry schema + method; the v9 upgrade keeps your analyses and tops records up instead of wiping), A5 (spectral flux replaces onset rate in Energy: AUC 0.86 → 0.90; LUFS measured and left out), P3–P5 (active-tape-first scheduling, pipelined lookups, 44.1 kHz decode) and L6 (explicit genre table). The A3 TempoCNN spike (deeptemp k16: 30/36 exact vs degara 26/36) is not adopted: its weights are AGPL v3 and it costs ~0.7 s per clip on the CPU backend. P2 (15 s excerpt) was rejected: it flipped major/minor on 8 of 71 clips. File:line references below are to `main` before Batch 1.

**How the evidence was gathered**
- **71 public 30 s Apple preview clips** (the same `audio-ssl.itunes.apple.com` AAC previews the app analyses), fetched through the public iTunes Search API, 8–12 per genre. Each was decoded to 44.1 kHz mono with the same `(L+R)/2` downmix Web Audio uses, then run through the app's **real `analyzePCM`** (`src/services/audioAnalysis.ts`, bundled for Node with esbuild, essentia.js 0.1.3), with both `multifeature` and `degara`.
- **Labels:** 36 tracks with a known BPM, 52 labelled high/low energy, 50 labelled happy/sad. The labels are my own and limited to uncontroversial cases. The DynamicComplexity and brightness hypotheses were written down before the measurements were run.
- **The real `buildNormalizer` / `sortTracksByFilters`** in simulations (partial coverage, mixed analysis methods, the boundary re-sync replica) and in micro-benchmarks at library scale (1k–15k tracks).
- **The real `buildCassettes`** matcher run over ~150 Apple genre names.
- Timings are Node on this Mac (14 cores). Browser WASM speed is in the same range: the CLAUDE.md spike figures scale to what I measured.

**Limits:** this is not your library, and the labelled set is small (enough to show a direction or a wrong sign, not to fine-tune weights). MusicKit playback paths were checked by reading the code and through a faithful replica of the handler, not live (no auth here).

---

## Top 12, ranked by impact

| # | Finding | Kind | Impact | Fix cost | Re-analysis? |
|---|---|---|---|---|---|
| 1 | **Each track change cancels your filter.** The auto-snap clears every "touched" flag, so filters never stack across tracks, and the slider positions you see are not filtering. | Logic | High | M (design) | No |
| 2 | **Background analysis stops for the whole session** whenever your library changed since the last visit | Bug | High | S | No |
| 3 | **A failed catalog request permanently tombstones up to 300 tracks** (offline, 429, expired token) | Bug | High | S + recovery | No (recovery sweep) |
| 4 | **Energy is partly inverted.** DynamicComplexity carries the wrong sign (AUC 0.22), so the loudest orchestral pieces score Energy 11–20. | Accuracy | High | XS | No (weights only) |
| 5 | **Mood is mostly Energy again.** Without the energy confound it scores 0.60. Brightness (45% weight) is noise (0.47); major/minor alone scores 0.80. | Accuracy | High | XS | No |
| 6 | **BPM octave errors on ~17% of tracks** (both methods). Slow ballads land at Pace P73–P96 (Moonlight Sonata = 163 BPM = the fastest track in the set). | Accuracy | High | L (R&D) | Yes |
| 7 | **The queue never re-sorts as analyses arrive.** A drag at unlock time (5 tracks analysed) gives a queue that's random for its first 10 tracks. | Logic | Med-High | S–M | No |
| 8 | **Each tape uses only a slice of every slider.** Values are library-relative and the blends are compressed: Rock Energy spans 36–57, Classical Mood 23–38. | Logic | Med-High | S | No |
| 9 | **multifeature costs 6× degara and isn't more accurate** (75% vs 72% exact). Its confidence doesn't flag octave errors, and the sort is biased toward degara tracks at Pace extremes (98% of the top 20). | Accuracy/Perf | Medium | S | No |
| 10 | **The normalizer is rebuilt on every slider tick**: 12 ms per tick at 10k tracks, 20 ms at 15k (the sort itself takes 0.04 ms) | Bug/Perf | Medium | XS | No |
| 11 | **Stop mid-tape, then touch a filter, and the queue restarts from scratch** (played tracks come back, index jumps to 0) | Bug | Medium | S | No |
| 12 | **Cassette bucketing:** 9 common genres land on two tapes, ~40 land on none (Disco, Funk, Motown, Downtempo, Romantic Era, Hard Bop, Dirty South…) | Logic | Medium | S | No |

Lower-impact items follow in each section.

---

## Part 1: Confirmed bugs

### B1. Background analysis dies for the session after a library revalidation (High)
**Today:** `useBackgroundAnalysis` guards with `startedRef` (`src/hooks/useBackgroundAnalysis.ts:26-30`) and depends on `[tracks, bulkAddFeatures]` (`:107`). On a cached start, `App` first sets `allTracks` from the IndexedDB snapshot (`src/App.tsx:108`). Then, if the background refetch finds *any* added, removed or reordered song, it sets `allTracks` again (`src/App.tsx:118`). React runs the cleanup (`cancelled = true`, `:102-106`), then re-runs the effect, which returns immediately because `startedRef.current` is already `true`.
**Effect:** if the refetch lands during the 10 s head start, the run exits at `:50` with nothing analysed. If it lands later, the run stops mid-way. In both cases nothing else gets analysed until the next page load, and the next load hits the same race whenever the library changed again. For anyone adding music regularly, the library is never fully analysed. Nothing is logged.
**Fix:** drop `startedRef`. Let the effect restart on a new track list (it already skips cached ids via `getAllKeys()`), or key the effect on a stable signature (track count + hash) so it restarts only for real changes. Optionally skip the 10 s delay on the restart. **Cost:** S. No re-analysis.

### B2. Transient catalog failures become permanent tombstones (High)
**Today:** `fetchPreviewUrls` swallows each failed 300-id catalog request (`src/services/appleMusic.ts:185-193`, `catch {/* skip chunk on error */}`). Both passes treat "no URL in the map" as "this track has no preview" and write a permanent tombstone (`usePreviewAnalysis.ts:51-59`, `useBackgroundAnalysis.ts:75-83`). Tombstones are never retried (by design, `featureCache.ts:17-21`).
**Effect:** one failed request (laptop offline, Wi-Fi drop, 429 rate limit, 5xx, or an expired developer token, which your deployment notes expect to happen before 2027-05-26) permanently marks up to 300 tracks as "NO PREVIEW". The background pass fetches every chunk up front, so going offline during that phase tombstones the **entire uncached library**. The library snapshot lets the app start with an expired token, and the background pass then runs over the cached track list. CLAUDE.md says "transient fetch/decode errors do NOT tombstone", but that only holds for the clip download, not for the catalog lookup.
**Fix:** have `fetchPreviewUrls` return `{ urls, answered: Set<libraryId> }`. Only tracks whose catalog response came back without a preview get a tombstone. Store `reason` and `at` on tombstones and retry them after ~30 days (catalog availability also changes over time). **Recovery:** existing tombstones have no `reason`, so on startup, re-queue every tombstone without a reason once. No version bump needed. **Cost:** S.

### B3. The normalizer is rebuilt on every slider tick (Medium, perf)
**Today:** `applyAll` calls `buildNormalizer(s.featuresMap)` inside every slider `onChange` (`src/components/PlaylistController.tsx:113`). Each call is 7 full sorts over the whole analysed library (`featureNormalize.ts:55-64`). The 2026-07-01 audit item D ("stop rebuilding the normalizer on every slider tick") was recorded as done, but this one call site never got it.
**Measured** (real code, synthetic features):

| Library | `buildNormalizer` | sort of 100 tracks with a prebuilt normalizer | what one slider tick costs today |
|---|---|---|---|
| 5,000 | 5.8 ms | 0.03 ms | 5.6 ms |
| 10,000 | 12.0 ms | 0.04 ms | 12.2 ms |
| 15,000 | 19.4 ms | 0.04 ms | 19.7 ms |

At 10–15k tracks a drag spends a full frame (16.7 ms) on this before React renders anything. The snap effect (`CassettePlayer.tsx:361`) and `TrackDisplay` (`TrackDisplay.tsx:22`) build their own copies as well.
**Fix:** one module-level memo, `getNormalizer(featuresMap)` backed by a `WeakMap` keyed on the Map identity, used by all four call sites. Sorting `Float64Array`s instead of `number[]` with a comparator makes each rebuild ~3–5× faster too. **Cost:** XS.

### B4. Stop, then any filter change, rebuilds the whole tape from scratch (Medium)
**Today:** `rebuild = playbackState === 'stopped'` (`PlaylistController.tsx:98-99`) sets `played = []` and moves `currentTrackIndex` to 0 (`:116-120`). The intent (CLAUDE.md) is "before the first Play, let NOW follow the filters", but `stopped` is also what you get after pressing STOP mid-tape (and briefly at every 20-track window end, `CassettePlayer.tsx:104-109`).
**Effect:** listen to 10 tracks, press STOP, nudge a slider, and the queue is rebuilt from all 100 tracks. Already-heard tracks come back, possibly the one you just stopped.
**Fix:** track history explicitly: a `playedIds` set in the store, filled on `nowPlayingItemDidChange`. Rebuild "now" only while `playedIds` is empty; otherwise exclude `playedIds` from the candidates. That also fixes the index-slice assumption used for `played` (B6). **Cost:** S.

### B5. The 2nd boundary after a re-sort can follow the stale window (Low)
**Today:** at a track boundary with `queueDirty`, the flag is cleared *first* (`CassettePlayer.tsx:124-125`). If MusicKit happened to auto-advance to the same track the new sort wants next, the window is not re-issued, but its later tracks are still in the old order. The next boundary then plays a stale track, `findIndex` jumps `currentTrackIndex` forward (`:136-139`), and the tracks in between count as "played" without being heard.
**Measured** (replica of the handler + real sort, 2,000 trials of fine-tuning the same slider by 2–15 during the next track): the next track was unchanged in 22.9% of nudges, and only 2% of those then played a stale track (index jump median 4). That works out to about **0.5% of nudges**. Real, but rare.
**Fix:** when dirty, compare the whole remaining window (`music.queue.items`) with `q[idx+1 … idx+20]` and re-issue if any item differs. Alternatively, keep the flag set until a boundary where the window was actually re-issued. **Cost:** XS.

### B6. Smaller confirmed issues (Low)
- **The first track after insert never snaps.** Insert sets `stopped`, so the snap is suppressed (`CassettePlayer.tsx:358`). Play doesn't change `currentTrack.id`, so the effect never re-runs (`:364`). During track 1 the sliders show last session's persisted values.
- **"Analyzing your tape… 3/20":** the denominator is capped at 20 (`PlaylistController.tsx:191`) while the unlock threshold is 5 (`:175`), so the counter suggests 20 are needed.
- **`played` is an index slice** (`PlaylistController.tsx:99`). After PREV or a `findIndex` jump it no longer matches what was actually heard. Fixed by `playedIds` (B4).
- **Persisted slider values never filter after a reload or on a new tape.** `partialize` saves the three values (`playerStore.ts:137-143`), but `touchedFilters` is not saved and is reset on insert (`:92`). What gets persisted is also usually the last *snapped* track's values (`snapFilters` writes them, `:79-80`), not anything the user set. See L1.

### Corrections for CLAUDE.md (the doc is wrong today)
- "The component algorithms are nearly free next to rhythm extraction" is false for degara (P3).
- "`applyAll` … builds the normalizer once per call" is true, but a call is one slider tick (B3).
- "multifeature (most accurate)" is not supported by measurement (A3).
- Known Limitations still says "`bpmConfidence` … unused", but the sort has used it since Batch 1.

---

## Part 2: Accuracy (how each parameter is detected)

### A1. Energy: DynamicComplexity has the wrong sign (High, weights only)
**Today:** `energy = 0.45·P(loudness) + 0.30·P(onsetRate) + 0.25·P(dynamicComplexity)` (`featureNormalize.ts:31, 72-76`), justified as "loud AND busy AND dynamically dense". Essentia's DynamicComplexity is the *average deviation from the global loudness*. It is **high for wide-dynamic music** (classical, acoustic, jazz) and **low for compressed, dense masters** (metal, EDM, modern pop).
**Measured** (AUC = probability that a labelled-high track scores above a labelled-low one; 0.5 = coin flip):

| Component | AUC for Energy |
|---|---|
| loudness | 0.82 |
| onsetRate | 0.79 |
| **dynamicComplexity** | **0.22** (inverted: high DC means *low* energy) |
| *composed today* | **0.75** |
| without DC | 0.84 |
| **DC inverted, `0.25·(100 − P(DC))`** | **0.86** |

Spearman(loudness, DC) = −0.46. Concrete cases: **O Fortuna scores Energy 11 and Ride of the Valkyries 20**, the two loudest orchestral tracks at the bottom of the scale, while Moby's *Porcelain* (calm, loudly mastered) scores 70. On the Rock tape every track lands between 36 and 57, because loud, compressed rock gets pulled down by its low DC (Mr. Brightside: loudness P83 → DC P1 → Energy 44).
**Fix:** invert DC (`100 − P`) or drop it. It's a one-line weight change and needs no re-analysis. **Caveat:** loudness is partly *mastering* loudness (Porcelain). The real fix for that is a level-independent "busy-ness" feature (spectral flux / onset strength), which needs a v9 re-analysis (see A5).

### A2. Mood: brightness carries the weight but measures Energy (High, weights only)
**Today:** `mood = 0.45·P(centroidHz) + 0.30·P(modeScore) + 0.25·P(danceability)` (`featureNormalize.ts:32, 77-81`).
**Measured:** overall mood AUC is 0.77, which looks fine. But happy and energetic songs overlap heavily in any set. To pull the two apart, I compared **12 happy-but-not-energetic** tracks (Here Comes the Sun, Three Little Birds, What a Wonderful World, Ho Hey, Girl from Ipanema…) with **8 sad-but-intense** tracks (Enter Sandman, Killing in the Name, Raining Blood, Lose Yourself, Firestarter, O Fortuna…):

| Signal | AUC on the happy/sad split, energy removed |
|---|---|
| mood today | 0.60 |
| centroid (45% weight) | 0.47 (chance) |
| danceability | 0.49 (chance) |
| energy today | 0.52 |
| **modeScore** (major/minor) | **0.80** |
| 0.55·mode + 0.45·dance | 0.75 |

Brightness separated happy from sad overall only because it tracks energy (its Energy AUC is 0.84). As built, the Mood slider is largely a second Energy slider: composed energy and mood correlate at Spearman 0.33, and Firestarter (Mood 71), Raining Blood (60) and Lose Yourself (54) rank mid-to-happy. The weakest signal on paper (mode, 0.58 overall) is the only one that separates valence once energy is taken out.
**Fix:** re-weight toward mode, e.g. `0.55·mode + 0.25·dance + 0.20·centroid`, and/or orthogonalise against energy (subtract the part of mood explained by energy before ranking). No re-analysis. Validate on your library by listening to the Mood 0–15 and 85–100 ends with Energy untouched.

### A3. BPM: octave errors dominate, and multifeature doesn't fix them (High, R&D)
**Measured** (36 tracks with known BPM; "exact" = within ±4%, MIREX Acc1):

| | exact | octave (×2 / ×½) | other | ms per 30 s clip |
|---|---|---|---|---|
| multifeature | **27 (75%)** | 6 (17%) | 3 | 1,534 (rhythm) / 1,831 (whole `analyzePCM`) |
| degara | **26 (72%)** | 7 (19%) | 3 | 271 / 569 |

- **Slow songs come out doubled:** Three Little Birds 74 → 147, One Love 76 → 152, Tears in Heaven 80 → 154, Someone Like You 67 → 136. Unlabelled slow tracks too: Moonlight Sonata 163 (P96, the fastest track in the set), Ain't No Sunshine 162 (P94), Skinny Love 152, My Funny Valentine 152.
- **Fast songs come out halved:** Blinding Lights 171 → 86 (P13), Happy 160 → 80 with multifeature (P8).
- The Spearman correlation between detected and true BPM is only **0.40**, and BPM carries no energy information (AUC 0.51). The LCD shows these BPMs as fact.
- **The two methods disagree on 7 of 71 clips (10%), 5 of them by an exact octave** (Lose Yourself MF 172 / DG 86, Happy MF 80 / DG 162, Gangsta's Paradise MF 80 / DG 161, Firestarter MF 71 / DG 141, Raining Blood MF 185 / DG 92). Since the active and background passes mix methods, *which pass reached a track first* decides whether its BPM is doubled.
- Onset rate cannot fix it: doubled slow songs (2.8–5.1 onsets/s) overlap genuinely fast ones (2.6–4.6), so no cheap rule exists in the stored features.

**Fix options:** (a) **R&D spike:** Essentia's `TempoCNN` (deeptemp, via essentia.js + tfjs in the worker) is the usual remedy for octave errors. Benchmark it on this harness's labelled set before committing (it adds a model file plus the tfjs runtime, and would need a v9 re-analysis). (b) Check whether RhythmExtractor2013's `estimates` histogram shows the half/double peak (cheap, also needs v9). (c) Meanwhile, use one method everywhere (A4). **Cost:** L. Re-analysis yes.

### A4. Confidence handling: biased, and it misses the errors it targets (Medium)
**Today:** pace distance uses `effPace = 50 + (pace − 50)·(0.4 + 0.6·conf)`, and degara records (no confidence) count as fully confident (`appleMusic.ts:308`, `audioAnalysis.ts:68-70`).
**Measured:**
- Median multifeature confidence is 0.50, so the shrink factor is 0.70. Even the best-scoring track (0.73) can't get past effPace 92, so a multifeature track can never match Pace 100 or Pace 0.
- **In a library half degara and half multifeature, 98% of the first 20 tracks for Pace 100 are degara tracks (97% for Pace 0; unbiased = 50%).** At mid targets it flips to 60% multifeature, because low-confidence tracks are pulled *to* 50, so shaky detections are favoured exactly at "medium pace".
- Confidence barely flags the errors: mean 0.57 when correct, 0.45 when wrong. The six octave errors scored 0.50, 0.59, 0.67, 0.50, 0.15 and 0.67, mostly *normal or high*. The beat trackers agree with each other on the doubled tempo.

**Fix:** use **degara for both passes**. It is about as accurate (A3), 3.2× faster per clip end to end (569 vs 1,831 ms), and gives one consistent method with no mixed-method octave disagreements. Drop the shrink, or replace it with a small additive penalty `+λ·(1−conf)` that never favours shaky tracks at mid targets. **Cost:** S. No re-analysis: existing multifeature records keep their (90%-identical) BPM.

### A5. Smaller accuracy notes
- **Loudness is the 30 s clip's summed energy^0.67**, so it measures mastering level, and Apple previews are not loudness-normalised. A v9 could add `LoudnessEBUR128` (integrated LUFS) plus spectral flux for "busy-ness" independent of level.
- **Mode comes from `KeyExtractor` with the default profile** on 30 s. It is still the best valence signal measured (A2); the `'temperley'` / `'edma'` profiles may do better on pop/EDM (v9).
- **Percentile ties:** `percentile()` returns the *top* of a tie block (`featureNormalize.ts:38-49`). With integer BPMs that biases common tempos upward by half the block (a few points). Mid-rank `(lessThan + lessOrEqual)/2` fixes it. XS, no re-analysis.

---

## Part 3: Logic and slider design

### L1. The sliders do two jobs, so filters don't survive a track change (High)
**Today:** a slider is both the *display* of the playing track (the auto-snap, `CassettePlayer.tsx:355-364`) and the *control* for the target. To keep the snap from filtering, `snapFilters` clears every touched flag (`playerStore.ts:79-80`). `applyAll` then sorts by the touched flags only (`PlaylistController.tsx:113`).
**Walk-through (while playing):** drag Energy to 90 and the queue is sorted by energy. Next track: the sliders jump to that track's values (Energy 88) and all flags clear. Drag Mood to 20 and the queue is re-sorted **by mood alone**. The Energy preference is silently gone, even though the Energy slider still shows 88. You can only build a two-slider filter by moving both sliders within the same track, or while stopped. The same thing makes persisted positions meaningless (B6).
**Fix (design):** separate the two jobs. The **thumb is the user's target**: it persists, keeps filtering, survives track changes and reloads, and clears with a small "×"/reset per slider. The **playing track's value** shows as a tick or ghost marker on the track (and stays on the LCD). The snap then moves only the marker. **Cost:** M (UI + store). No re-analysis.

### L2. The queue doesn't re-sort as analyses arrive (Med-High)
**Today:** the sort runs only on slider or subgenre events (`PlaylistController.tsx:131-152`), with unanalysed tracks always last (`appleMusic.ts:317-319`). The sliders unlock at 5 analysed tracks (`:175`), and the active tape takes about 47–61 s to analyse fully (model below).
**Measured** (real sort, 300 trials, Energy target 90, 100-track queue): mean |target − true energy| of the **next 10 tracks**:

| tracks analysed at drag time | today | unknowns placed at their expected distance | full coverage |
|---|---|---|---|
| 5 | 39.9 | 36.2 | 11.0 |
| 10 | 39.9 | 32.5 | 11.0 |
| 25 | 23.6 | 23.5 | 11.0 |
| 50 | 16.5 | 16.5 | 11.0 |

A random pick scores about 41. A drag right after unlock gives a queue that's effectively unfiltered, and it stays that way because nothing re-sorts later.
**Fix:** while any filter is set, re-run the upcoming-only sort when new features land for upcoming tracks (debounced ~1 s; mark `queueDirty` while playing). Also place unanalysed tracks at their *expected* distance, `E|t−U| = (t² + (100−t)²)/200` per set dimension, instead of last, so a known bad match can't beat an unknown. **Cost:** S–M. No re-analysis.

### L3. Each tape uses only a slice of the sliders (Med-High)
**Today:** percentiles are library-wide (`featureNormalize.ts:55-64`), and Energy/Mood are weighted averages of three percentiles, which crowds them toward the middle.
**Measured:** across the 71 clips, Pace spans 1–100 (sd 29) but **Energy only 11–84 (sd 17) and Mood 8–90 (sd 19)**. With independent components, 16% of tracks reach Pace ≥ 85 but only 2% reach Energy ≥ 85. Per tape (library-relative):

| Tape | Energy today | DC inverted + blend re-ranked | ranked within the tape |
|---|---|---|---|
| Rock | 36–57 | 21–79 | 8–100 |
| Classical | 11–46 (Mood 23–38) | 1–39 | 13–100 |
| Hip-Hop | 55–84 | 51–96 | 11–100 |
| Folk | 39–67 | 8–63 | 13–100 |

On the Rock tape today, Energy 0–35 and 58–100 all mean the same thing. When two sliders are set, Pace distances (spread 0–100) also outweigh Energy and Mood distances (compressed).
**Fix:** (1) re-rank each composed blend into a percentile, so all three sliders are uniform 0–100. (2) Rank within the **current tape's pool**, so every slider spans the whole range on every tape. The LCD NRG/MOD would then read tape-relative; a design call. **Cost:** S. No re-analysis.

### L4. "Nearest first" plays through the whole tape, matches then anti-matches (Medium)
**Today:** the sort orders the entire pool by distance (`appleMusic.ts:317`). After the good matches, the queue drifts steadily toward the *opposite* of the target, and it comes out as a gradient (90, 88, 86…). Similar tracks also clump by artist or album.
**Fix (design):** define a **match band** (distance ≤ ~20 per set dimension, widening if the band holds fewer than ~15 tracks), play the band **shuffled** with an artist-spacing rule, then the rest. That fits "Mixtape *Filters*" better than an ordering. **Cost:** S–M. No re-analysis.

### L5. The 100-track cap (backlog C7, still open) (Medium)
`loadCassetteQueue` keeps 100 random tracks (`appleMusic.ts:238`), and "All" filters only those (`PlaylistController.tsx:106-108`) while subgenres search the whole tape. With A4, L2 and B1 fixed, the background pass covers the whole tape anyway, and sorting 3,000 tracks with a memoised normalizer takes ~3.6 ms (measured). **Recommend removing the cap**: MusicKit still only gets a 20-track window. **Cost:** S.

### L6. Cassette bucketing: substring keywords (Medium, upstream of the filters)
`matchesGenre` uses `genre.includes(keyword)` (`appleMusic.ts:198-201`, keywords `types/music.ts:15-47`). Running the real `buildCassettes` over Apple's genre names:
- **On two tapes:** Alternative Rap → Rock + Hip-Hop; Dancehall and Dubstep → Electronic + Reggae; Alternative Folk / Alternative Country / Folk-Rock → Rock + Folk; Pop/Rock → Rock + Pop; Vocal Jazz → Jazz + Pop; Reggaeton y Hip-Hop → Hip-Hop + Reggae.
- **Unexpected single tape:** Worldwide (all world music) → Reggae, Anime → Electronic, Instrumental and Original Score → Classical, R&B/Soul and Neo-Soul → Hip-Hop.
- **On no tape (unplayable in Kassette):** Disco, Funk, Motown, Doo Wop, Downtempo, Industrial, Hardcore, Dirty South, Big Band, Hard Bop, Dixieland, Ragtime, Honky Tonk, Romantic Era, Impressionist, Choral, Renaissance, Minimalism, Modern Era, Soundtrack, Latin, Salsa y Tropical, New Age, Gospel, Christmas, Lo-Fi…

**Fix:** an explicit genre → tape table (exact names, with substring as fallback) plus an "Other" bucket or best-effort mapping. Count your own unbucketed tracks first: `allTracks.length` vs the union of `cassettes[].tracks`. **Cost:** S.

---

## Part 4: Performance

### P1. Normalizer per tick: see B3 (XS, biggest drag-smoothness win)

### P2. Component algorithms are >50% of the degara pass (Medium)
**Measured** (median per 30 s clip): RhythmExtractor2013 multifeature 1,534 ms, degara 271 ms. **OnsetRate 157**, KeyExtractor 71, DynamicComplexity 29, Danceability 21, Loudness 8, SpectralCentroidTime 8, arrayToVector 5. The six components total **~300 ms, more than degara's rhythm step**. A full-library background run is about 10k × 0.57 s ÷ 4 workers ≈ 24 min of 4 busy cores.
**Options:** run the components on the middle 15 s (roughly halves them; changes values, so v9), or drop DC if A1 removes it from Energy (saves 29 ms; keep it stored if you might want it later). With A4 (degara everywhere), the active tape goes from ~1.83 s to ~0.57 s per clip, the biggest single speed-up.

### P3. Worker pool: cap, dispatch, priority (Low-Med)
`POOL_SIZE = min(4, hardwareConcurrency − 1)` (`analysisClient.ts:32`), which is 4 workers on this 14-core Mac. Dispatch is plain round-robin with no awareness of load or priority (`:58-63`), and both passes run 6 lanes each (`CONCURRENCY = 6`).
**Model** (discrete-event, measured costs, 0.35 s fetch+decode per clip): the active tape's 100 tracks finish in **47 s alone vs 61 s once the background pass joins at 10 s (+30%)**. Priority dispatch brings it back to 52 s. The 6 active lanes, not the worker count, are the ceiling. **Fix:** a priority queue in `analysisClient` (active requests first, least-busy worker), and pause background dispatch while the inserted tape still has unanalysed upcoming tracks. Consider 6 workers on ≥ 8-core machines. **Cost:** S–M.

### P4. I/O shape (Low)
- The active pass does one IndexedDB `get` per queue track to find uncached ones (`usePreviewAnalysis.ts:38-40`), thousands with a subgenre pool. Use the in-memory `featuresMap` (already fully loaded at boot, `App.tsx:78`).
- The background pass fetches preview URLs for the **whole** uncached library (34 sequential requests at 10k) before analysing anything (`useBackgroundAnalysis.ts:59-67`). Pipeline it chunk by chunk (this also shrinks B2's blast radius).
- It walks tracks in library order. Prioritise the inserted or focused tape, then the rest.
- The active pass analyses from queue index 0, so after a mid-play subgenre change the first lanes go to already-played tracks. Start at `currentTrackIndex`.

### P5. Decode path (Low)
Clips are decoded in a shared real-time `AudioContext` (`analysisShared.ts:7-9`), which resamples to the output device's rate (48 kHz on some of this Mac's devices), then re-rendered to 44.1 kHz in an `OfflineAudioContext` (`analysisClient.ts:66-77`). That is two resampling passes, and it opens the audio device for no reason. Decoding with `new OfflineAudioContext(1, 1, 44100).decodeAudioData()` returns 44.1 kHz directly, leaving only a channel average. Memory: up to 12 decoded stereo buffers in flight (~10.6 MB each).

**Not an issue:** WASM memory. 60 consecutive `analyzePCM` runs kept the heap flat (35 MB, one growth step to 60 MB when multifeature starts, then flat). The `.delete()` discipline works.

---

## Part 5: Caching

### K1. Tombstones on transient errors: see B2 (High)

### K2. A version bump wipes everything (Medium)
`onupgradeneeded` deletes the store (`featureCache.ts:43-47`), so every schema change means hours of re-analysis for a 10k library (v8 already did it once). Records don't say which method or schema produced them (method is only implied by `bpmConfidence` being present).
**Fix, before v9:** add `schema` and `method` fields to each record. On upgrade, keep old records, and let a lazy pass recompute only what changed (most v9 ideas add features rather than change existing ones). Mixed-schema percentiles stay valid per component as long as each component's definition is unchanged.

### K3. The normalizer includes stale entries (Low)
Every cached record feeds the distribution (`App.tsx:78-81` → `buildNormalizer`), including songs removed from the library and songs from a previous account on this browser (sign-out clears only the library snapshot). Build the normalizer over ids in the current library (or the current tape, L3).

### K4. Minor
- Decode failures (`!res.ok`, decode errors) are retried every session forever. Keep a failure count and back off.
- Records are keyed by library id (`i.…`). A re-added song gets a new id and is re-analysed. Keying by `catalogId` (with the library id as an alias) would avoid that.

`libraryCache.ts` itself is fine. Its revalidation is what triggers B1.

---

## Suggested batches

**Batch 1: bugs, no re-analysis, ~1 session**
B1 background restart · B2 tombstone only on answered lookups + recovery sweep · B3 shared memoised normalizer · B4 `playedIds` history · B5 window-compare re-sync · B6 small fixes · CLAUDE.md corrections.

**Batch 2: accuracy by re-weighting, no re-analysis, XS–S (one branch, listen-test on your library)**
A1 invert/drop DC · A2 mode-weighted mood · A4 degara everywhere + penalty instead of shrink · A5 mid-rank ties · L3 re-ranked blends.

**Batch 3: filter semantics, needs your design sign-off**
L1 thumb = target, marker = playing track (the headline UX fix) · L2 live re-sort + expected-distance placement · L3 tape-relative ranking · L4 match band + shuffle + artist spacing · L5 drop the 100 cap.

**Batch 4: v9, re-analysis (do K2 first so it's the last wipe)**
A3 tempo R&D (TempoCNN spike on this harness's labelled set) · A5 LUFS + spectral flux · P2 component excerpt · P3 scheduler · P4/P5 I/O and decode · L6 genre table (independent, can go anytime).

---

## Appendix: per-clip results

The harness lives in the session scratchpad (`harness/run.ts`, `analyze.ts`, `sim.ts`, `bench.ts`, `genres.ts`, `sched.mjs`, `tempo.mjs`), not in the repo. Pace/NRG/MOOD are the real normalizer's percentiles over these 71 clips.

| Tape | Track | True BPM | E | V | MF BPM (conf) | DG BPM | Pace | NRG | MOOD |
|---|---|---|---|---|---|---|---|---|---|
| Rock | Metallica – Enter Sandman | 123 | H | sad | 123 (0.59) | 122 | 54 | 45 | 29 |
| Rock | RATM – Killing in the Name *(cover version found)* | | H | sad | 86 (0.43) | 86 | 13 | 36 | 48 |
| Rock | AC/DC – Highway to Hell | 116 | H | | 117 (0.58) | 117 | 46 | 47 | 63 |
| Rock | The Beatles – Here Comes the Sun | 129 | | happy | 129 (0.53) | 129 | 59 | 53 | 63 |
| Rock | Radiohead – Creep *(acoustic version)* | 92 | | sad | 109 (0.30) | 110 | 35 | 41 | 55 |
| Rock | Queen – Don't Stop Me Now | 156 | H | happy | 156 (0.43) | 156 | 92 | 57 | 64 |
| Rock | Foo Fighters – Everlong | 158 | H | | 156 (0.45) | 156 | 92 | 48 | 84 |
| Rock | Nirvana – Smells Like Teen Spirit | 117 | H | | 118 (0.53) | 118 | 48 | 45 | 68 |
| Rock | The Killers – Mr. Brightside | 148 | H | | 148 (0.58) | 148 | 77 | 44 | 89 |
| Rock | Katrina & the Waves – Walking on Sunshine | 110 | H | happy | 110 (0.72) | 110 | 38 | 43 | 82 |
| Rock | R.E.M. – Everybody Hurts | | L | sad | 94 (0.36) | 94 | 20 | 49 | 47 |
| Rock | Slayer – Raining Blood | | H | sad | 185 (0.50) | 92 | 100 | 44 | 60 |
| Hip-Hop | Eminem – Lose Yourself | 171 | H | sad | 172 (0.38) | 86 | 99 | 70 | 54 |
| Hip-Hop | Pharrell – Happy | 160 | H | happy | **80** (0.50) | 162 | 8 | 72 | 60 |
| Hip-Hop | Kendrick Lamar – HUMBLE. | 150 | H | | 150 (0.49) | 150 | 80 | 84 | 32 |
| Hip-Hop | Outkast – Hey Ya! | 159 | H | happy | 156 (0.52) | 161 | 92 | 68 | 51 |
| Hip-Hop | Dr. Dre – Still D.R.E. | 93 | | | 93 (0.73) | 93 | 18 | 79 | 66 |
| Hip-Hop | Coolio – Gangsta's Paradise | 80 | | sad | 80 (0.65) | 161 | 8 | 60 | 70 |
| Hip-Hop | Bill Withers – Ain't No Sunshine | | L | sad | 162 (0.52) | 162 | 94 | 55 | 30 |
| Hip-Hop | Lizzo – Good as Hell | 96 | H | happy | 96 (0.66) | 96 | 24 | 70 | 49 |
| Hip-Hop | DMX – X Gon' Give It to Ya *(remix)* | | H | | 99 (0.52) | 99 | 27 | 67 | 25 |
| Electronic | Avicii – Levels | 126 | H | happy | 126 (0.46) | 126 | 56 | 52 | 59 |
| Electronic | Daft Punk – Get Lucky | 116 | | happy | 116 (0.71) | 116 | 42 | 73 | 51 |
| Electronic | Daft Punk – One More Time | 123 | H | happy | 123 (0.70) | 123 | 54 | 73 | 77 |
| Electronic | Brian Eno – An Ending (Ascent) | | L | | 133 (0.07) | 133 | 63 | 14 | 31 |
| Electronic | Aphex Twin – Avril 14th | | L | | 156 (0.55) | 156 | 92 | 25 | 42 |
| Electronic | Skrillex – Scary Monsters… | 140 | H | | 137 (0.25) | 140 | 70 | 66 | 49 |
| Electronic | deadmau5 – Strobe | 128 | | | **88** (0.43) | 88 | 15 | 39 | 36 |
| Electronic | The Prodigy – Firestarter | | H | sad | 71 (0.59) | 141 | 1 | 73 | 71 |
| Electronic | Moby – Porcelain | | L | sad | 95 (0.71) | 95 | 23 | 70 | 72 |
| Reggae | Bob Marley – Three Little Birds | 74 | | happy | **147** (0.59) | 147 | 75 | 48 | 59 |
| Reggae | Bob Marley – One Love | 76 | | happy | **152** (0.67) | 152 | 85 | 49 | 89 |
| Reggae | Bob Marley – Redemption Song | | L | | 115 (0.29) | 114 | 41 | 47 | 78 |
| Reggae | Sean Paul – Get Busy | 100 | H | happy | 100 (0.69) | 100 | 28 | 70 | 68 |
| Reggae | Toots & the Maytals – Pressure Drop | | | happy | 148 (0.56) | 148 | 77 | 60 | 52 |
| Reggae | Shaggy – It Wasn't Me | | | happy | 95 (0.71) | 95 | 23 | 68 | 90 |
| Classical | Debussy – Clair de Lune | | L | | 144 (0.25) | 152 | 73 | 27 | 32 |
| Classical | Satie – Gymnopédie No. 1 | | L | sad | 75 (0.64) | 75 | 4 | 32 | 31 |
| Classical | Beethoven – Moonlight Sonata I | | L | sad | 163 (0.34) | 163 | 96 | 35 | 23 |
| Classical | Barber – Adagio for Strings | | L | sad | 135 (0.06) | 137 | 65 | 11 | 32 |
| Classical | Mozart – Eine kleine Nachtmusik I | | | happy | 128 (0.54) | 128 | 58 | 21 | 38 |
| Classical | Rossini – William Tell Overture, Finale | | H | happy | 150 (0.24) | 150 | 80 | 46 | 34 |
| Classical | Orff – O Fortuna | | H | sad | 137 (0.32) | 137 | 70 | **11** | 26 |
| Classical | Wagner – Ride of the Valkyries | | H | | 98 (0.36) | 98 | 25 | **20** | 36 |
| Folk | Bon Iver – Skinny Love | | L | sad | 152 (0.46) | 152 | 85 | 42 | 38 |
| Folk | Johnny Cash – Hurt | | L | sad | 91 (0.56) | 91 | 17 | 48 | 38 |
| Folk | Simon & Garfunkel – The Sound of Silence | | L | sad | 105 (0.39) | 105 | 32 | 47 | 62 |
| Folk | John Denver – Take Me Home, Country Roads | | | happy | 83 (0.45) | 83 | 10 | 39 | 65 |
| Folk | Mumford & Sons – I Will Wait | | H | happy | 132 (0.42) | 132 | 62 | 67 | 44 |
| Folk | The Lumineers – Ho Hey | 80 | | happy | 78 (0.47) | 78 | 6 | 43 | 63 |
| Folk | Eric Clapton – Tears in Heaven | 80 | L | sad | **154** (0.50) | 154 | 86 | 40 | 40 |
| Folk | Dolly Parton – Jolene | 111 | | | 110 (0.64) | 110 | 38 | 65 | 33 |
| Jazz | Dave Brubeck – Take Five | 172 | | | 165 (0.26) | 165 | 97 | 62 | 41 |
| Jazz | Miles Davis – Blue in Green | | L | sad | 111 (0.15) | 112 | 39 | 26 | 36 |
| Jazz | Louis Armstrong – What a Wonderful World | | L | happy | 72 (0.31) | 108 | 3 | 39 | 51 |
| Jazz | Benny Goodman – Sing, Sing, Sing | | H | happy | 108 (0.43) | 107 | 34 | 67 | 67 |
| Jazz | John Coltrane – Giant Steps | | H | | 143 (0.39) | 143 | 72 | 36 | 34 |
| Jazz | Chet Baker – My Funny Valentine | | L | sad | 152 (0.10) | 147 | 85 | 47 | 8 |
| Jazz | Stan Getz – The Girl from Ipanema | | | happy | 130 (0.48) | 130 | 61 | 54 | 29 |
| Jazz | Miles Davis – So What | | | | 136 (0.41) | 136 | 68 | 41 | 34 |
| Pop | Adele – Someone Like You | 67 | L | sad | **136** (0.15) | 135 | 68 | 57 | 18 |
| Pop | Mark Ronson – Uptown Funk | 115 | H | happy | 117 (0.67) | 115 | 46 | 69 | 71 |
| Pop | Lady Gaga – Bad Romance | 119 | H | | 119 (0.69) | 119 | 49 | 67 | 44 |
| Pop | Gary Jules – Mad World | | L | sad | 87 (0.42) | 87 | 14 | 42 | 34 |
| Pop | Sinéad O'Connor – Nothing Compares 2 U | | L | sad | 120 (0.60) | 120 | 51 | 49 | 56 |
| Pop | Dua Lipa – Levitating | 103 | H | happy | 103 (0.62) | 103 | 30 | 77 | 45 |
| Pop | Billie Eilish – when the party's over | | L | sad | 126 (0.16) | 123 | 56 | 63 | 20 |
| Pop | The Weeknd – Blinding Lights *(remix found)* | 171 | H | | **86** (0.67) | 84 | 13 | 57 | 55 |
| Pop | Taylor Swift – Shake It Off | 160 | H | happy | 162 (0.43) | 161 | 94 | 62 | 74 |
| Pop | Michael Jackson – Billie Jean | 117 | | | 117 (0.65) | 117 | 46 | 52 | 67 |
| Pop | Bee Gees – Stayin' Alive | 104 | | happy | 104 (0.73) | 104 | 31 | 43 | 67 |
