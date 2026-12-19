import { useMemo, useRef, useState } from 'react';
import ConsultForm, { ConsultInfo } from './components/ConsultForm';
import RemainingRoadmap from './components/RemainingRoadmap';
import MonthlyTimetable from './components/MonthlyTimetable';
import JourneySummary from './components/JourneySummary';
import AdminPage from './components/AdminPage';
import ExportBar from './components/ExportBar';
import {
  Course,
  MATH_GYO_SEQUENCE,
  SCI_GYO_SEQUENCE,
  TimeSlot,
  Track,
  TRACKS,
  TrackPlan,
  defaultHiddenIds,
  posToEndYM,
  posToStartYM,
  ymLabel,
} from './data/roadmap';
import { journeySummary, nowIndex, remainingCourses } from './lib/logic';
import { StoreData, defaultStore, loadStore, mergePlans, saveStore } from './lib/store';

type Page = 'consult' | 'admin';

/** 상담 월 = 오늘의 실제 월(미래로 바꾸지 않음) */
const THIS_MONTH = new Date().getMonth() + 1;

const DEFAULT_CONSULT: ConsultInfo = {
  studentName: '',
  grade: '중1',
  month: THIS_MONTH,
  mathIdx: MATH_GYO_SEQUENCE.indexOf('중3-2학기'),
  sciIdx: SCI_GYO_SEQUENCE.indexOf('중2-2학기'),
};

/** 저장/불러오기 파일 형식: 과정·여정 데이터 + 이 학생의 상담 상태 */
interface SavedFile {
  version: 1;
  courses: Course[];
  plans?: Record<Track, TrackPlan>;
  consult?: {
    info: ConsultInfo;
    track: Track;
    shifts: Record<string, number>;
    slotOverrides: Record<string, TimeSlot>;
    hidden: string[];
    /** 보이는 수학 레인 수(1~3) */
    mathLaneCount?: number;
    /** 시간표에서 세션을 따로 움직이기로 한 교과 수학 과정 id */
    unlinked?: string[];
    /** 진도와 무관하게 다시 듣기로 로드맵에 넣은 교과 과정 id */
    forced?: string[];
    viewIdx?: number; // (구버전 파일 호환용, 지금은 쓰지 않음)
  };
}

// 레포 루트의 logo.png (GitHub Pages 기준). 없으면 α 마크로 대체.
const LOGO_URL = `${import.meta.env.BASE_URL}logo.png`;

export default function App() {
  const [page, setPage] = useState<Page>('consult');
  const [store, setStoreState] = useState<StoreData>(() => loadStore());
  const updateCourses = (fn: (courses: Course[]) => Course[]) =>
    setStoreState((prev) => {
      const next = { ...prev, courses: fn(prev.courses) };
      saveStore(next);
      return next;
    });
  const setStore = (next: StoreData) => {
    setStoreState(next);
    saveStore(next);
  };

  const [info, setInfo] = useState<ConsultInfo>(DEFAULT_CONSULT);
  const [track, setTrack] = useState<Track>('영재학교');
  const [shifts, setShifts] = useState<Record<string, number>>({});
  const [slotOverrides, setSlotOverrides] = useState<Record<string, TimeSlot>>({});
  // 처음엔 수학 교과 공통수학2 다음 과목(대수~기하)을 접어 둠 → 로드맵 아래 '숨긴 과목'에서 클릭해 추가
  const [hidden, setHidden] = useState<string[]>(() => defaultHiddenIds(store.courses));
  // 로드맵 수학 레인: 처음엔 '수학 교과'만, + 버튼으로 기본심화 → 심화를 연다
  const [mathLaneCount, setMathLaneCount] = useState(1);
  // 시간표에서 월·수/화·목 세션을 따로 움직이기로 한 교과 수학 과정(기본은 함께 움직임)
  const [unlinked, setUnlinked] = useState<string[]>([]);
  const setUnlinkedFor = (id: string, v: boolean) =>
    setUnlinked((u) => (v ? (u.includes(id) ? u : [...u, id]) : u.filter((x) => x !== id)));
  // 이미 지난 진도지만 다시 듣기로 로드맵에 넣은 교과 과정(예: 중2까지 마쳤어도 중2-1학기 수학 다시)
  const [forced, setForced] = useState<string[]>([]);
  const setForcedFor = (id: string, v: boolean) =>
    setForced((f) => (v ? (f.includes(id) ? f : [...f, id]) : f.filter((x) => x !== id)));
  /** 초기화: 이 학생의 상담 상태(이동·숨김·레인·분리·다시 듣기)와 과정·여정 데이터를 기본값으로 */
  const resetAll = () => {
    if (
      !confirm(
        '초기화할까요?\n\n· 학생 상담 상태(블록 이동, 추가/제거, 레인, 세션 분리, 다시 듣기)를 지웁니다\n· 과정·수업 시간·입시 단계 데이터를 앱 기본값으로 되돌립니다 (관리 탭에서 고친 내용도 지워집니다)\n\n저장한 JSON 파일은 그대로 남습니다.'
      )
    )
      return;
    const def = defaultStore();
    setStore(def);
    setInfo(DEFAULT_CONSULT);
    setTrack('영재학교');
    setShifts({});
    setSlotOverrides({});
    setHidden(defaultHiddenIds(def.courses));
    setMathLaneCount(1);
    setUnlinked([]);
    setForced([]);
  };
  const [logoOk, setLogoOk] = useState(true);

  const atIdx = useMemo(() => nowIndex(info.grade, info.month), [info.grade, info.month]);
  const progress = useMemo(
    () => ({ mathCurrent: info.mathIdx + 1, sciCurrent: info.sciIdx + 1, forced }),
    [info.mathIdx, info.sciIdx, forced]
  );
  const visibleCourses = useMemo(() => store.courses.filter((c) => !hidden.includes(c.id)), [store.courses, hidden]);
  const plan = store.plans[track];
  const journey = useMemo(
    () => journeySummary(visibleCourses, plan, track, atIdx, shifts, progress),
    [visibleCourses, plan, track, atIdx, shifts, progress]
  );

  const exportRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 인쇄 요약용 진도 표기: -1(아직 안 함)이면 '없음'
  const mathProgress = info.mathIdx < 0 ? '없음' : MATH_GYO_SEQUENCE[info.mathIdx];
  const sciProgress = info.sciIdx < 0 ? '없음' : SCI_GYO_SEQUENCE[info.sciIdx];
  const today = new Date().toLocaleDateString('ko-KR');
  const remaining = remainingCourses(visibleCourses, track, atIdx, shifts, forced);
  const firstExam = journey.milestones[0];

  // ── 저장 / 불러오기 (JSON 파일) ─────────────────────────
  const saveFile = () => {
    const data: SavedFile = {
      version: 1,
      courses: store.courses,
      plans: store.plans,
      consult: { info, track, shifts, slotOverrides, hidden, mathLaneCount, unlinked, forced },
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `상담_${info.studentName || '학생'}_${track}_${stamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const loadFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<SavedFile>;
      if (!Array.isArray(parsed.courses)) throw new Error('courses 배열이 없습니다');
      setStore({ courses: parsed.courses, plans: mergePlans(parsed.plans) });
      const c = parsed.consult;
      if (c) {
        setInfo({ ...c.info, month: THIS_MONTH }); // 상담 월은 항상 오늘 기준
        setTrack(c.track);
        setShifts(c.shifts ?? {});
        setSlotOverrides(c.slotOverrides ?? {});
        setHidden(c.hidden ?? []);
        setMathLaneCount(c.mathLaneCount ?? 1);
        setUnlinked(c.unlinked ?? []);
        setForced(c.forced ?? []);
      }
      alert('불러왔습니다.');
    } catch (e) {
      alert('파일을 읽지 못했습니다: ' + (e as Error).message);
    }
  };

  return (
    <div className="app">
      <header className="app-header no-print">
        <div className="brand">
          <a className="logo" href="#" onClick={(e) => e.preventDefault()}>
            {logoOk ? (
              <img src={LOGO_URL} alt="알파학원" onError={() => setLogoOk(false)} />
            ) : (
              <span className="mark">α</span>
            )}
            <span>
              <b>알파학원</b>
              <small>입시 상담 로드맵</small>
            </span>
          </a>
          <nav className="page-nav">
            <button className={page === 'consult' ? 'active' : ''} onClick={() => setPage('consult')}>
              상담
            </button>
            <button className={page === 'admin' ? 'active' : ''} onClick={() => setPage('admin')}>
              관리
            </button>
          </nav>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
              e.target.value = '';
            }}
          />
          {page === 'admin' && (
            <div className="file-bar">
              <button className="primary" onClick={saveFile}>
                💾 저장
              </button>
              <button onClick={() => fileRef.current?.click()}>📂 불러오기</button>
            </div>
          )}
        </div>
      </header>

      {page === 'admin' ? (
        <section className="card">
          <p className="muted">
            과정의 개설 월·기간·요일·시작시간·담당 선생님과 학교별 입시 단계·시험을 편집합니다. 브라우저에 자동 저장되며 JSON으로 백업할 수 있습니다.
          </p>
          <AdminPage store={store} onChange={setStore} />
        </section>
      ) : (
        <>
          {/* 히어로: 큰 제목 + 입력 칩 + 버튼 */}
          <section className="hero no-print">
            <div className="hero-l">
              <div className="eyebrow">Roadmap · {track}</div>
              <h2>
                {info.studentName ? `${info.studentName} 학생의 ` : ''}
                {track} 로드맵
              </h2>
              <div className="chip-bar">
                <ConsultForm value={info} onChange={setInfo} />
                {/* 목표 학교: 목록을 펼쳐서 버튼으로 */}
                <div className="seg" role="radiogroup" aria-label="목표 학교">
                  <span className="k">목표</span>
                  {TRACKS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="radio"
                      aria-checked={track === t}
                      className={track === t ? 'on' : ''}
                      onClick={() => setTrack(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              {journey.milestones.length > 0 && (
                <div className="chip-bar exam-bar">
                  {journey.milestones.map((m) => (
                    <span key={m.name} className="chip stat" title={`${m.name}까지`}>
                      ◆ {m.name} · {ymLabel(Math.floor(m.pos))} {m.half ? '중순' : '초'} · <b>{m.monthsLeft < 1 ? '이번 달' : `${m.monthsLeft}개월`}</b>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="hero-r">
              <button className="primary" onClick={saveFile}>
                💾 저장
              </button>
              <button onClick={() => fileRef.current?.click()}>📂 불러오기</button>
              <button onClick={resetAll} title="학생 상담 상태와 과정 데이터를 기본값으로">
                ↺ 초기화
              </button>
              <ExportBar targetRef={exportRef} />
            </div>
          </section>

          <div className="export-region" ref={exportRef}>
            {/* 인쇄/PNG용 요약 헤더 */}
            <div className="export-summary">
              <h2>
                {info.studentName ? `${info.studentName} 학생 · ` : ''}
                {track} 준비 로드맵
              </h2>
              <p>
                현재 {info.grade} {info.month}월 · 수학 진도 {mathProgress} 완료 · 과학 진도 {sciProgress} 완료
                {firstExam ? ` · ${firstExam.name}까지 ${firstExam.monthsLeft}개월` : ''}
                <span className="gen-date"> · 상담일 {today}</span>
              </p>
            </div>

            <section className="card hero-card">
              <div className="card-head">
                <span className="eyebrow">Roadmap</span>
                <h2>
                  {track} 합격까지 남은 과목
                  <span className="muted">
                    · {remaining.length}개 과정 · {plan.phases.length}단계
                  </span>
                </h2>
              </div>
              <div className="roadmap-scroll">
                <RemainingRoadmap
                  courses={visibleCourses}
                  form={info}
                  track={track}
                  plan={plan}
                  atIdx={atIdx}
                  shifts={shifts}
                  onShiftChange={(id, shift) => setShifts((s) => ({ ...s, [id]: shift }))}
                  onCourseRange={(id, r) =>
                    updateCourses((cs) =>
                      cs.map((c) => (c.id === id ? { ...c, start: posToStartYM(r.startPos), end: posToEndYM(r.endPos) } : c))
                    )
                  }
                  onCourseChange={(course) => updateCourses((cs) => cs.map((c) => (c.id === course.id ? course : c)))}
                  onHide={(id) => {
                    setHidden((h) => (h.includes(id) ? h : [...h, id]));
                    setForcedFor(id, false); // 다시 듣기로 넣었던 과정을 빼면 다시 듣기도 해제
                  }}
                  hiddenCourses={store.courses.filter((c) => hidden.includes(c.id))}
                  onShow={(id) => setHidden((h) => h.filter((x) => x !== id))}
                  forced={forced}
                  onForcedChange={setForcedFor}
                  mathLaneCount={mathLaneCount}
                  onMathLaneCountChange={setMathLaneCount}
                  unlinked={unlinked}
                  onUnlinkedChange={setUnlinkedFor}
                />
              </div>
              <JourneySummary summary={journey} />
            </section>

            <section className="card">
              <div className="card-head">
                <span className="eyebrow">Timetable</span>
                <h2>월별 시간표</h2>
              </div>
              <MonthlyTimetable
                courses={visibleCourses}
                progress={progress}
                track={track}
                atIdx={atIdx}
                shifts={shifts}
                slotOverrides={slotOverrides}
                onSessionMove={(key, courseId, sessionIdx, slot) => {
                  // 드래그로 옮긴 요일·시간 → 과정의 수업 시간(관리 탭·상세 정보)에 반영
                  updateCourses((cs) =>
                    cs.map((c) => (c.id === courseId ? { ...c, schedule: c.schedule.map((s, i) => (i === sessionIdx ? { ...slot } : s)) } : c))
                  );
                  // 예전 방식의 학생별 이동값이 남아 있으면 지워서 과정 데이터가 그대로 보이게
                  setSlotOverrides((s) => {
                    if (!(key in s)) return s;
                    const { [key]: _drop, ...rest } = s;
                    return rest;
                  });
                }}
                onSessionResize={(key, courseId, sessionIdx, slot) => {
                  // 시간 늘리기/줄이기 → 과정의 수업 시간(관리 탭 데이터)에 반영
                  updateCourses((cs) =>
                    cs.map((c) =>
                      c.id === courseId
                        ? { ...c, schedule: c.schedule.map((s, i) => (i === sessionIdx ? { ...s, start: slot.start, end: slot.end } : s)) }
                        : c
                    )
                  );
                  // 이 학생이 요일/시간을 옮겨 둔 세션이면 그 값도 같이 맞춘다
                  setSlotOverrides((s) => (s[key] ? { ...s, [key]: { ...s[key], start: slot.start, end: slot.end } } : s));
                }}
                onCourseChange={(course) => updateCourses((cs) => cs.map((c) => (c.id === course.id ? course : c)))}
                onHideCourse={(id) => setHidden((h) => (h.includes(id) ? h : [...h, id]))}
                unlinked={unlinked}
                onUnlinkedChange={setUnlinkedFor}
              />
            </section>
          </div>

          <footer className="app-footer no-print">
            <small>목표 학교 1곳 기준 · 남은 과목만 표시 · 블록 클릭 = 선택(시작·종료월 표시), 선택된 블록 다시 클릭 = 편집 팝업 · 과정·단계·시험은 [관리] 탭에서도 수정</small>
          </footer>
        </>
      )}
    </div>
  );
}
