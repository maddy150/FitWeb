import React, { useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  BarChart3,
  Bot,
  Brain,
  Database,
  GitBranch,
  HeartPulse,
  History,
  Layers,
  Link2,
  Moon,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Watch,
} from 'lucide-react';
import type { AppSectionId } from '../types/health';

interface LandingPageProps {
  onOpenApp: (section?: AppSectionId) => void;
}

const HERO_IMAGE = '/src/assets/images/hero_athlete_dark_1797009967276.jpg';
const WEARABLE_IMAGE = '/src/assets/images/biometric_wearable_studio_1797009968385.jpg';

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenApp }) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [wearableImgFailed, setWearableImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-[#090A0C] text-[#F2F4F7]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-[#1A1D24] bg-[#090A0C]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            className="font-display text-2xl font-bold tracking-tight text-[#F2F4F7] whitespace-nowrap shrink-0"
          >
            FitWeb
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#94A3B8]"
          >
            <a
              href="#capabilities"
              className="hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#methodology"
              className="hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0"
            >
              Methodology
            </a>
            <a
              href="#architecture"
              className="hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <button
              type="button"
              onClick={() => onOpenApp('dashboard')}
              className="hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Demo
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onOpenApp('dashboard')}
              className="rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8F135]"
            >
              Open Demo
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="mx-auto max-w-[1320px] px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-2">
              <div>
                <p className="text-xs font-medium tracking-wide text-[#94A3B8]">
                  Personal Biometrics · Transparent Scoring · Multi-User Isolation
                </p>
                <h1 className="mt-4 font-display text-[clamp(2.5rem,4.4vw,4.1rem)] font-bold leading-[1.03] tracking-tight text-[#F2F4F7] text-balance">
                  Know what your body can absorb before you train.
                </h1>
                <p className="mt-5 max-w-xl text-base leading-relaxed text-[#A1AAB8]">
                  FitWeb unifies daily heart rate variability, sleep architecture, training strain,
                  and nutrition into an auditable readiness model. Built with strict manual vs.
                  wearable data attribution and isolated per-user cloud architecture.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenApp('dashboard')}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#B8F135] px-5 py-3 text-sm font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8F135]"
                  >
                    <span>Explore Demo Dashboard</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <a
                    href="#architecture"
                    className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#111317] px-5 py-3 text-sm font-medium text-[#E2E8F0] hover:border-[#384050] transition-colors whitespace-nowrap shrink-0"
                  >
                    Inspect Architecture
                  </a>
                </div>
              </div>

              <div className="mt-10 pt-6 border-t border-[#1A1D24] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#94A3B8]">
                <span>Recovery Scale 1–100%</span>
                <span aria-hidden="true">·</span>
                <span>Cardiovascular Strain 0.0–21.0</span>
                <span aria-hidden="true">·</span>
                <span>Phase 1 Demonstration Dataset</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[300px] lg:min-h-[440px] overflow-hidden rounded-xl border border-[#1E222A] bg-[#111317]">
                {!heroImgFailed ? (
                  <img
                    src={HERO_IMAGE}
                    alt="Athlete securing a matte-black biometric strap before training in a dark concrete gym"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full min-h-[300px] flex-col items-center justify-center bg-gradient-to-br from-[#14171D] to-[#0B0C0F] p-8 text-center">
                    <Activity className="h-10 w-10 text-[#B8F135]" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium text-[#E2E8F0]">
                      FitWeb Biometric Telemetry Studio
                    </p>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090A0C]/85 via-[#090A0C]/20 to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-5 flex items-end justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#94A3B8]">Continuous Recovery &amp; Load Modeling</p>
                    <p className="mt-0.5 text-sm font-medium text-[#F2F4F7]">
                      Built for athletes, students, and transparent biometric analysis
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column physiological capabilities strip */}
          <div className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[#1E222A] bg-[#1E222A] sm:grid-cols-2 lg:grid-cols-4">
            <div className="bg-[#101216] p-5">
              <p className="text-xs text-[#94A3B8]">Autonomic Baseline</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-[#F2F4F7] tabular-nums">
                HRV + RHR
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#8A94A6]">
                75% of daily readiness derived from rolling 30-day autonomic baselines.
              </p>
            </div>
            <div className="bg-[#101216] p-5">
              <p className="text-xs text-[#94A3B8]">Cardiovascular Load</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-[#F2F4F7] tabular-nums">
                0.0 – 21.0
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#8A94A6]">
                Logarithmic 5-zone heart rate strain curve that scales non-linearly with intensity.
              </p>
            </div>
            <div className="bg-[#101216] p-5">
              <p className="text-xs text-[#94A3B8]">Sleep Architecture</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-[#F2F4F7] tabular-nums">
                Deep · REM · Light
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#8A94A6]">
                Duration sufficiency weighted alongside sleep efficiency and wake interruptions.
              </p>
            </div>
            <div className="bg-[#101216] p-5">
              <p className="text-xs text-[#94A3B8]">Data Provenance</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-[#B8F135] tabular-nums">
                Manual / OAuth
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#8A94A6]">
                Manual logs and Google Health v4 wearable imports remain strictly separated.
              </p>
            </div>
          </div>
        </section>

        {/* Capabilities Section — Global + Personal Hybrid ML */}
        <section id="capabilities" className="border-t border-[#1A1D24] py-16 lg:py-20">
          <div className="mx-auto max-w-[1320px] px-6">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-medium text-[#B8F135]">Platform Capabilities</p>
                <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#F2F4F7] sm:text-4xl text-balance">
                  Hybrid intelligence uniting trained ML, statistics, and grounded AI.
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#38BDF8]" aria-hidden="true" />
                  <span>Trained ML</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#B8F135]" aria-hidden="true" />
                  <span>Statistical Analytics</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#F59E0B]" aria-hidden="true" />
                  <span>Gemini + RAG</span>
                </span>
              </div>
            </div>

            {/* Top Core Intelligence Row */}
            <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Primary 3 ML Pillars */}
              <div className="lg:col-span-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Brain className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
                        Trained ML
                      </span>
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-[#F2F4F7]">
                      Global Machine Learning
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#9CA3AF]">
                      Trained ML models identify behavioural clusters and unusual patterns using
                      relevant public research datasets.
                    </p>
                  </div>
                  <p className="mt-5 pt-4 border-t border-[#1A1D24] font-mono text-[11px] text-[#8A94A6]">
                    K-Means · Isolation Forest
                  </p>
                </div>

                <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <UserCheck className="h-5 w-5 text-[#B8F135]" aria-hidden="true" />
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8F135]">
                        Adaptive
                      </span>
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-[#F2F4F7]">
                      Personalized Intelligence
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#9CA3AF]">
                      Learns individual baselines and identifies deviations and changes across a
                      user&apos;s historical health records.
                    </p>
                  </div>
                  <p className="mt-5 pt-4 border-t border-[#1A1D24] font-mono text-[11px] text-[#8A94A6]">
                    Median/MAD · Within-Person
                  </p>
                </div>

                <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Layers className="h-5 w-5 text-[#F59E0B]" aria-hidden="true" />
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#F59E0B]">
                        Hybrid ML
                      </span>
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-[#F2F4F7]">
                      Hybrid Intelligence
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#9CA3AF]">
                      Combines global research-cohort patterns with personal intelligence, with
                      personalization increasing as sufficient personal history accumulates.
                    </p>
                  </div>
                  <p className="mt-5 pt-4 border-t border-[#1A1D24] font-mono text-[11px] text-[#8A94A6]">
                    Readiness-Gated Weighting
                  </p>
                </div>
              </div>

              {/* Connected Health Data + Studio Wearable Photography */}
              <div className="lg:col-span-4 rounded-xl border border-[#1E222A] bg-[#101216] overflow-hidden flex flex-col">
                <div className="h-36 sm:h-40 w-full bg-[#14171D] overflow-hidden relative">
                  {!wearableImgFailed ? (
                    <img
                      src={WEARABLE_IMAGE}
                      alt="Matte black screenless biometric strap resting on dark stone"
                      referrerPolicy="no-referrer"
                      onError={() => setWearableImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center bg-[#14171D]">
                      <Watch className="h-9 w-9 text-[#94A3B8]" aria-hidden="true" />
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#101216] via-transparent to-transparent" />
                </div>
                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8]">
                        <Link2 className="h-3.5 w-3.5 text-[#B8F135]" aria-hidden="true" />
                        <span>Data Pipeline</span>
                      </span>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
                        OAuth / Manual
                      </span>
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-[#F2F4F7]">
                      Connected Health Data
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                      Supports the existing Google Health integration and connected wearable data
                      workflow with separated provenance.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Remaining 6 Capabilities Grid */}
            <div className="mt-6 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[#1E222A] bg-[#1E222A] sm:grid-cols-2 lg:grid-cols-3">
              <div className="bg-[#101216] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <HeartPulse className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8F135]">
                      Statistical
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[#F2F4F7]">
                    Recovery &amp; Readiness Analytics
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                    Combines HRV, resting heart rate and sleep using FitWeb&apos;s recovery
                    calculation (45% HRV / 30% RHR / 25% Sleep).
                  </p>
                </div>
              </div>

              <div className="bg-[#101216] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Moon className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8F135]">
                      Statistical
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[#F2F4F7]">
                    Advanced Sleep Analytics
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                    Analyzes sleep duration, sleep stages when available, sleep performance and
                    historical sleep patterns.
                  </p>
                </div>
              </div>

              <div className="bg-[#101216] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Activity className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8F135]">
                      Statistical
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[#F2F4F7]">
                    Activity &amp; Performance Analytics
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                    Tracks activity, energy expenditure, workout patterns and changes over time.
                  </p>
                </div>
              </div>

              <div className="bg-[#101216] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <GitBranch className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
                      ML + Stats
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[#F2F4F7]">
                    Behavioural Pattern Discovery
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                    Uses clustering, anomaly detection, trends and exploratory relationships to
                    reveal patterns across health metrics.
                  </p>
                </div>
              </div>

              <div className="bg-[#101216] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Bot className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#F59E0B]">
                      Gemini + RAG
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[#F2F4F7]">
                    AI Health Coach
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                    Uses Gemini and RAG to explain validated analytics and provide contextual
                    wellness insights grounded in available records.
                  </p>
                </div>
              </div>

              <div className="bg-[#101216] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <History className="h-4 w-4 text-[#CBD5E1]" aria-hidden="true" />
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
                      Time Series
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[#F2F4F7]">
                    Historical Health Intelligence
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                    Visualizes changes, trends and relationships across historical records.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenApp('analytics')}
                  className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#B8F135] hover:underline cursor-pointer self-start"
                >
                  <span>Preview Analytics Workspace</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Methodology & Data Provenance */}
        <section id="methodology" className="border-t border-[#1A1D24] py-16 lg:py-20">
          <div className="mx-auto max-w-[1320px] px-6">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="text-xs font-medium text-[#B8F135]">Analytical Methodology</p>
                <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#F2F4F7] text-balance">
                  Built for real engineering review, not marketing claims.
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-[#9CA3AF]">
                  Every calculation shown in the FitWeb demonstration dashboard executes directly in
                  unit-tested TypeScript functions. When Firebase and Google Health OAuth are
                  connected in subsequent phases, the same pipeline consumes live user records.
                </p>
              </div>

              <div className="lg:col-span-7 divide-y divide-[#1E222A] border-y border-[#1E222A]">
                <div className="py-5 flex items-start justify-between gap-6">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F2F4F7]">
                      Autonomic Recovery Model
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                      Normalized HRV ratio (0.70x–1.25x baseline), resting heart rate delta, and
                      sleep sufficiency combined into a 1–100 readiness score.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#B8F135] whitespace-nowrap shrink-0">
                    Unit Tested
                  </span>
                </div>

                <div className="py-5 flex items-start justify-between gap-6">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F2F4F7]">
                      Logarithmic Strain Accumulation
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                      Weighted minutes across Heart Rate Zones 1–5 mapped onto a saturating 0.0–21.0
                      cardiovascular load scale.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#94A3B8] whitespace-nowrap shrink-0">
                    0.0 – 21.0
                  </span>
                </div>

                <div className="py-5 flex items-start justify-between gap-6">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F2F4F7]">
                      Strict Demonstration Labeling
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                      Phase 1 displays deterministic 7-day sample telemetry clearly flagged as
                      demonstration data—never masquerading as live wearable sync.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#94A3B8] whitespace-nowrap shrink-0">
                    Verified
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* End-to-End 7-Layer Hybrid ML System Architecture */}
        <section id="architecture" className="border-t border-[#1A1D24] py-16 lg:py-20">
          <div className="mx-auto max-w-[1320px] px-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-medium text-[#B8F135]">
                  End-to-End System Architecture
                </p>
                <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#F2F4F7] text-balance">
                  How raw wearable data becomes grounded health intelligence.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#9CA3AF]">
                  Seven isolated layers separate data validation, statistical analytics, trained
                  machine-learning inference, and natural-language AI interpretation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenApp('auth')}
                className="inline-flex items-center gap-2 text-xs font-semibold text-[#E2E8F0] hover:text-[#B8F135] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                <span>View Firebase Setup Readiness</span>
              </button>
            </div>

            {/* Connected 7-Layer Pipeline Diagram */}
            <div className="mt-10 flex flex-col">
              {/* Row 1: Layers 1 -> 2 */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-11 lg:items-stretch">
                {/* Layer 1 */}
                <div className="lg:col-span-5 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#1A1D24]">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-semibold text-[#B8F135]">01</span>
                      <h3 className="text-sm font-semibold text-[#F2F4F7]">Data Acquisition</h3>
                    </div>
                    <Database className="h-4 w-4 text-[#94A3B8] shrink-0" aria-hidden="true" />
                  </div>
                  <ul className="mt-4 space-y-2 text-xs text-[#CBD5E1]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Fitbit / Google Health integration</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Wearable-derived health metrics</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Sleep, activity, heart-rate, HRV, recovery and related records</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Personal historical health records</span>
                    </li>
                  </ul>
                </div>

                {/* Connector 1 -> 2 */}
                <div className="flex items-center justify-center py-1 lg:col-span-1 lg:py-0" aria-hidden="true">
                  <ArrowDown className="h-5 w-5 text-[#384050] lg:hidden" />
                  <ArrowRight className="hidden h-5 w-5 text-[#384050] lg:block" />
                </div>

                {/* Layer 2 */}
                <div className="lg:col-span-5 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#1A1D24]">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-semibold text-[#B8F135]">02</span>
                      <h3 className="text-sm font-semibold text-[#F2F4F7]">
                        Data Processing &amp; Validation
                      </h3>
                    </div>
                    <ShieldCheck className="h-4 w-4 text-[#B8F135] shrink-0" aria-hidden="true" />
                  </div>
                  <ul className="mt-4 space-y-2 text-xs text-[#CBD5E1]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Data normalization and preprocessing</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Missing-data handling (no fabricated defaults)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Data provenance and verification tagging</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                      <span>Exclusion of questionable or unverified records from ML analytics</span>
                    </li>
                  </ul>
                </div>
              </div>

              {/* Vertical Fan-Out Connector */}
              <div className="flex flex-col items-center py-3" aria-hidden="true">
                <div className="h-5 w-px bg-[#242933]" />
                <div className="hidden lg:flex w-1/2 items-start justify-between border-t border-[#242933]">
                  <div className="flex flex-col items-center">
                    <div className="h-4 w-px bg-[#38BDF8]/60" />
                    <ArrowDown className="h-3.5 w-3.5 -mt-1 text-[#38BDF8]" />
                  </div>
                  <div className="flex flex-col items-center">
                    <div className="h-4 w-px bg-[#B8F135]/60" />
                    <ArrowDown className="h-3.5 w-3.5 -mt-1 text-[#B8F135]" />
                  </div>
                </div>
                <ArrowDown className="h-4 w-4 text-[#384050] lg:hidden" />
              </div>

              {/* Row 2: Parallel Layers 3 & 4 */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Layer 3 — Global ML */}
                <div className="rounded-xl border border-[#38BDF8]/30 bg-[#101216] p-6 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#1A1D24]">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-xs font-semibold text-[#38BDF8]">03</span>
                        <h3 className="text-sm font-semibold text-[#F2F4F7]">
                          Global ML Intelligence
                        </h3>
                      </div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
                        Trained ML
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-[#9CA3AF]">
                      Genuinely trained machine-learning models developed using public research
                      datasets (cohort patterns, not medical norms):
                    </p>
                    <ul className="mt-3 space-y-2 text-xs text-[#CBD5E1]">
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#38BDF8] shrink-0" aria-hidden="true" />
                        <span>K-Means clustering for behavioural pattern discovery</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#38BDF8] shrink-0" aria-hidden="true" />
                        <span>Isolation Forest for anomaly detection</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#38BDF8] shrink-0" aria-hidden="true" />
                        <span>
                          Multiple specialized model variants for activity, sleep, cardiovascular
                          and biometric patterns
                        </span>
                      </li>
                    </ul>
                  </div>
                  <p className="mt-4 pt-3 border-t border-[#1A1D24] font-mono text-[11px] text-[#8A94A6]">
                    Feature-matched pure-TypeScript inference · Incompatible variants skipped
                  </p>
                </div>

                {/* Layer 4 — Personal Intelligence */}
                <div className="rounded-xl border border-[#B8F135]/30 bg-[#101216] p-6 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#1A1D24]">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-xs font-semibold text-[#B8F135]">04</span>
                        <h3 className="text-sm font-semibold text-[#F2F4F7]">
                          Personal Intelligence
                        </h3>
                      </div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8F135]">
                        Per-User Isolation
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-[#9CA3AF]">
                      Learns each authenticated user&apos;s own physiological reference independently
                      of demonstration or other users&apos; data:
                    </p>
                    <ul className="mt-3 space-y-2 text-xs text-[#CBD5E1]">
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                        <span>Adaptive personal baselines</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                        <span>Median/MAD-based deviation analysis</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                        <span>Personal behavioural trends and historical pattern analysis</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
                        <span>Within-person anomaly detection when sufficient history is available</span>
                      </li>
                    </ul>
                  </div>
                  <p className="mt-4 pt-3 border-t border-[#1A1D24] font-mono text-[11px] text-[#8A94A6]">
                    Statistical baselines + Within-Person Isolation Forest
                  </p>
                </div>
              </div>

              {/* Vertical Converge Connector */}
              <div className="flex flex-col items-center py-3" aria-hidden="true">
                <div className="hidden lg:flex w-1/2 items-end justify-between border-b border-[#242933]">
                  <div className="h-4 w-px bg-[#38BDF8]/60" />
                  <div className="h-4 w-px bg-[#B8F135]/60" />
                </div>
                <div className="h-4 w-px bg-[#242933]" />
                <ArrowDown className="h-4 w-4 -mt-1 text-[#B8F135]" />
              </div>

              {/* Row 3: Layer 5 — Hybrid Intelligence */}
              <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
                  <div className="lg:col-span-7">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-semibold text-[#F59E0B]">05</span>
                      <h3 className="text-sm font-semibold text-[#F2F4F7]">Hybrid Intelligence</h3>
                      <Layers className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
                    </div>
                    <ul className="mt-3 space-y-2 text-xs text-[#CBD5E1]">
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                        <span>
                          Combines global research-cohort intelligence with individual behavioural
                          patterns.
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                        <span>
                          Gradually increases personalization as more valid personal data becomes
                          available.
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                        <span>
                          Uses data-readiness thresholds rather than generating conclusions from
                          insufficient data.
                        </span>
                      </li>
                    </ul>
                  </div>

                  {/* Conceptual Adaptive Weighting Visual */}
                  <div className="lg:col-span-5 rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4 space-y-3">
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#94A3B8]">
                      <span>Early History</span>
                      <span>→</span>
                      <span className="text-[#B8F135]">Growing Personal History</span>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="w-20 text-[10px] font-mono text-[#8A94A6] shrink-0">
                          Cohort Prior
                        </span>
                        <div className="h-2 flex-1 rounded-full bg-[#1A1D24] overflow-hidden flex">
                          <div className="h-full w-4/5 bg-[#38BDF8]" />
                          <div className="h-full w-1/5 bg-[#B8F135]" />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-20 text-[10px] font-mono text-[#8A94A6] shrink-0">
                          Transition
                        </span>
                        <div className="h-2 flex-1 rounded-full bg-[#1A1D24] overflow-hidden flex">
                          <div className="h-full w-1/2 bg-[#38BDF8]" />
                          <div className="h-full w-1/2 bg-[#B8F135]" />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-20 text-[10px] font-mono text-[#8A94A6] shrink-0">
                          Personal Lead
                        </span>
                        <div className="h-2 flex-1 rounded-full bg-[#1A1D24] overflow-hidden flex">
                          <div className="h-full w-1/5 bg-[#38BDF8]" />
                          <div className="h-full w-4/5 bg-[#B8F135]" />
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      Conceptual progression — exact blend adapts dynamically with verified history
                      length.
                    </p>
                  </div>
                </div>
              </div>

              {/* Vertical Connector 5 -> 6 */}
              <div className="flex flex-col items-center py-3" aria-hidden="true">
                <div className="h-4 w-px bg-[#242933]" />
                <ArrowDown className="h-4 w-4 -mt-1 text-[#F59E0B]" />
              </div>

              {/* Row 4: Layers 6 -> 7 */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-11 lg:items-stretch">
                {/* Layer 6 — AI Interpretation */}
                <div className="lg:col-span-5 rounded-xl border border-[#F59E0B]/30 bg-[#101216] p-6">
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#1A1D24]">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-semibold text-[#F59E0B]">06</span>
                      <h3 className="text-sm font-semibold text-[#F2F4F7]">AI Interpretation</h3>
                    </div>
                    <Sparkles className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
                  </div>
                  <ul className="mt-4 space-y-2 text-xs text-[#CBD5E1]">
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                      <span>Gemini-powered AI Coach</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                      <span>Retrieval-Augmented Generation (RAG)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                      <span>
                        Explains validated ML findings and personal health trends in natural
                        language
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
                      <span>
                        Does not independently invent measurements or claim medical diagnoses
                      </span>
                    </li>
                  </ul>
                </div>

                {/* Connector 6 -> 7 */}
                <div className="flex items-center justify-center py-1 lg:col-span-1 lg:py-0" aria-hidden="true">
                  <ArrowDown className="h-5 w-5 text-[#384050] lg:hidden" />
                  <ArrowRight className="hidden h-5 w-5 text-[#384050] lg:block" />
                </div>

                {/* Layer 7 — User Experience */}
                <div className="lg:col-span-5 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#1A1D24]">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-semibold text-[#B8F135]">07</span>
                      <h3 className="text-sm font-semibold text-[#F2F4F7]">User Experience</h3>
                    </div>
                    <BarChart3 className="h-4 w-4 text-[#B8F135] shrink-0" aria-hidden="true" />
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[
                      'Recovery & Readiness',
                      'Sleep Analytics',
                      'Activity and Workout Tracking',
                      'Health Analytics',
                      'AI Coach',
                      'Historical Reports and visual insights',
                    ].map((surface) => (
                      <div
                        key={surface}
                        className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] px-3 py-2 text-xs text-[#E2E8F0]"
                      >
                        {surface}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Clear Distinction: Statistical vs Trained ML vs Gemini RAG */}
            <div className="mt-8 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[#1E222A] bg-[#1E222A] md:grid-cols-3">
              <div className="bg-[#0B0D10] p-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#B8F135]">
                  Traditional Statistical Analytics
                </p>
                <p className="mt-2 text-xs leading-relaxed text-[#9CA3AF]">
                  Deterministic recovery formula, rolling and Median/MAD adaptive baselines, sleep
                  debt, regularity, and exploratory rank associations computed directly from logged
                  history.
                </p>
              </div>
              <div className="bg-[#0B0D10] p-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#38BDF8]">
                  Trained ML Models
                </p>
                <p className="mt-2 text-xs leading-relaxed text-[#9CA3AF]">
                  Offline-trained K-Means clustering and Global/Within-Person Isolation Forest
                  variants executed via pure-TypeScript inference for unsupervised pattern and
                  anomaly detection.
                </p>
              </div>
              <div className="bg-[#0B0D10] p-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#F59E0B]">
                  Gemini Natural-Language Layer
                </p>
                <p className="mt-2 text-xs leading-relaxed text-[#9CA3AF]">
                  RAG-grounded explanation layer that interprets validated records, statistics, and
                  ML findings in plain English—never generating scores or medical diagnoses.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#1A1D24] py-10">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-4 px-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-display text-lg font-bold text-[#F2F4F7]">FitWeb</p>
            <p className="mt-1 text-xs text-[#8A94A6]">
              Personal Health &amp; Biometric Intelligence Platform · B.Tech AI Major Project
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-[#94A3B8]">
            <button
              type="button"
              onClick={() => onOpenApp('dashboard')}
              className="hover:text-[#F2F4F7] transition-colors cursor-pointer"
            >
              Demo Dashboard
            </button>
            <button
              type="button"
              onClick={() => onOpenApp('devices')}
              className="hover:text-[#F2F4F7] transition-colors cursor-pointer"
            >
              Wearable Architecture
            </button>
            <button
              type="button"
              onClick={() => onOpenApp('auth')}
              className="hover:text-[#F2F4F7] transition-colors cursor-pointer"
            >
              Account Setup
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
