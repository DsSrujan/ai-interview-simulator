import { useState, useRef, useEffect } from 'react';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = "https://xxxcqtebhllawrovbwrl.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_wimWtPIZL63jEwIGdtazkg_T2lnqhcT";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export default function App() {
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState('interview');
  const [dbHistory, setDbHistory] = useState([]);

  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [currentQuestion, setCurrentQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [drillDepth, setDrillDepth] = useState(0);
  const [totalAsked, setTotalAsked] = useState(0);

  const [currentTranscript, setCurrentTranscript] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [evaluation, setEvaluation] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const fileInputRef = useRef(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) setUser(user);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (!session?.user) reset();
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (user && activeTab === 'dashboard') fetchCloudHistory();
  }, [activeTab, user]);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    if (!authEmail || !authPassword) return alert('Please complete all fields.');
    setAuthLoading(true);
    try {
      if (authMode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({ email: authEmail, password: authPassword });
        if (error) throw error;
        alert('Account created! Please sign in.');
      }
    } catch (err) {
      alert(`Error: ${err.message}`);
    } finally {
      setAuthLoading(false);
    }
  };

  const fetchCloudHistory = async () => {
    try {
      const { data, error } = await supabase
        .from('performance_scores')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      setDbHistory(data.map(r => ({
        id: r.id,
        date: new Date(r.created_at).toLocaleDateString(),
        resume_name: r.resume_name,
        score: r.score,
        evaluation: r.evaluation_text,
      })));
    } catch (err) {
      console.error('Cloud sync failed:', err.message);
    }
  };

  const speakQuestion = (text) => {
    window.speechSynthesis.cancel();
    if (!text) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  };

  const handleResumeSubmit = async () => {
    if (!file) return;
    setLoading(true);
    reset();
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await fetch('http://127.0.0.1:8000/api/v1/generate-questions', { method: 'POST', body: formData });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setCurrentQuestion(data.initial_question);
      setTotalAsked(1);
      setHistory([{ role: 'assistant', text: data.initial_question }]);
      speakQuestion(data.initial_question);
    } catch {
      alert('Could not reach backend.');
    } finally {
      setLoading(false);
    }
  };

  const startRecording = async () => {
    audioChunksRef.current = [];
    window.speechSynthesis.cancel();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      mr.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      mr.onstop = async () => {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        await uploadAudio(blob);
        stream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setIsRecording(true);
    } catch {
      alert('Microphone access denied.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const uploadAudio = async (blob) => {
    setAudioLoading(true);
    const formData = new FormData();
    formData.append('file', new File([blob], 'response.webm', { type: 'audio/webm' }));
    try {
      const res = await fetch('http://127.0.0.1:8000/api/v1/process-audio', { method: 'POST', body: formData });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setCurrentTranscript(data.transcript);
    } catch {
      alert('Audio processing failed.');
    } finally {
      setAudioLoading(false);
    }
  };

  const handleNextTurn = async () => {
    if (!currentTranscript) return alert('Please record a response first.');
    setAudioLoading(true);
    const updatedHistory = [...history, { role: 'user', text: currentTranscript }];
    setHistory(updatedHistory);
    try {
      const res = await fetch('http://127.0.0.1:8000/api/v1/chat-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history: updatedHistory, drill_depth: drillDepth, total_questions_asked: totalAsked }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.is_complete) {
        await handleFinalEvaluation(updatedHistory);
      } else {
        setCurrentQuestion(data.next_question);
        setDrillDepth(data.drill_depth);
        setTotalAsked((prev) => prev + 1);
        setCurrentTranscript('');
        setHistory([...updatedHistory, { role: 'assistant', text: data.next_question }]);
        speakQuestion(data.next_question);
      }
    } catch {
      alert('Failed to process conversation step.');
    } finally {
      setAudioLoading(false);
    }
  };

  const handleFinalEvaluation = async (finalHistory) => {
    setAudioLoading(true);
    try {
      const res = await fetch('http://127.0.0.1:8000/api/v1/evaluate-assessment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history: finalHistory }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      await supabase.from('performance_scores').insert([{
        user_id: user.id,
        resume_name: file ? file.name : 'Resume.pdf',
        score: data.score,
        evaluation_text: data.evaluation,
      }]);
      setEvaluation(data.evaluation);
    } catch (err) {
      alert(`Evaluation error: ${err.message}`);
    } finally {
      setAudioLoading(false);
    }
  };

  const handleFile = (f) => { if (f && f.type === 'application/pdf') setFile(f); };
  const handleDrop = (e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files[0]); };

  const reset = () => {
    window.speechSynthesis.cancel();
    setFile(null);
    setCurrentQuestion('');
    setHistory([]);
    setDrillDepth(0);
    setTotalAsked(0);
    setCurrentTranscript('');
    setEvaluation('');
  };

  // ─── AUTH SCREEN ───────────────────────────────────────────────────────────
  if (!user) {
    return (
      <div style={s.authWrapper}>
        <style>{css}</style>
        <div style={s.authCard}>
          <div style={s.authLogoRow}>
            <div style={s.authLogoIcon}>
              <i className="ti ti-brain" style={{ fontSize: 26, color: '#fff' }} />
            </div>
            <div>
              <div style={s.authLogoTitle}>InterviewAI</div>
              <div style={s.authLogoSub}>Powered by AI</div>
            </div>
          </div>
          <h2 style={s.authTitle}>{authMode === 'login' ? 'Welcome back' : 'Create account'}</h2>
          <p style={s.authSubtitle}>{authMode === 'login' ? 'Sign in to continue your practice sessions' : 'Start your interview prep journey'}</p>
          <form onSubmit={handleAuthSubmit} style={s.formGroup}>
            <div style={s.inputWrapper}>
              <i className="ti ti-mail" style={s.inputIcon} />
              <input type="email" style={s.input} value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="Email address" />
            </div>
            <div style={s.inputWrapper}>
              <i className="ti ti-lock" style={s.inputIcon} />
              <input type="password" style={s.input} value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} placeholder="Password" />
            </div>
            <button type="submit" disabled={authLoading} style={s.gradientBtn}>
              {authLoading
                ? <><i className="ti ti-loader-2 spin" style={{ marginRight: 8 }} />Verifying…</>
                : authMode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>
          <div style={s.toggleLink} onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}>
            {authMode === 'login' ? "Don't have an account? Sign up" : 'Already registered? Sign in'}
          </div>
        </div>
      </div>
    );
  }

  // ─── MAIN APP ──────────────────────────────────────────────────────────────
  return (
    <div style={s.appContainer}>
      <style>{css}</style>

      {/* ── SIDEBAR (30%) ── */}
      <div style={s.leftSidebar}>
        <div style={s.logoRow}>
          <div style={s.logoIcon}><i className="ti ti-brain" style={{ fontSize: 24, color: '#fff' }} /></div>
          <div>
            <div style={s.logoTitle}>InterviewAI</div>
            <div style={s.logoSub}>Powered by AI</div>
          </div>
        </div>

        {/* Stats bar */}
        <div style={s.sidebarStatsRow}>
          <div style={s.sidebarStat}>
            <div style={s.sidebarStatNum}>{dbHistory.length}</div>
            <div style={s.sidebarStatLabel}>Sessions</div>
          </div>
          <div style={s.sidebarStatDivider} />
          <div style={s.sidebarStat}>
            <div style={s.sidebarStatNum}>
              {dbHistory.length > 0 ? Math.round(dbHistory.reduce((a, b) => a + (b.score || 0), 0) / dbHistory.length) : '—'}
            </div>
            <div style={s.sidebarStatLabel}>Avg Score</div>
          </div>
          <div style={s.sidebarStatDivider} />
          <div style={s.sidebarStat}>
            <div style={s.sidebarStatNum}>{currentQuestion && !evaluation ? '🔴' : '—'}</div>
            <div style={s.sidebarStatLabel}>Status</div>
          </div>
        </div>

        <div style={s.profileSection}>
          <div style={s.avatarCircle}>
            {user.email?.[0]?.toUpperCase() ?? 'U'}
          </div>
          <div style={{ overflow: 'hidden' }}>
            <div style={s.profileName}>{user.email?.split('@')[0]}</div>
            <div style={s.profileSub}>{user.email}</div>
          </div>
        </div>

        <div style={s.navSectionLabel}>Navigation</div>
        <nav style={s.navigationMenu}>
          {[
            { id: 'interview', icon: 'ti-briefcase', label: 'Interview Loop', desc: 'Live mock sessions', badge: currentQuestion && !evaluation ? 'Live' : null },
            { id: 'dashboard', icon: 'ti-chart-line', label: 'Performance', desc: 'View past results' },
            { id: 'tips', icon: 'ti-bulb', label: 'Interview Tips', desc: 'Strategies & advice' },
          ].map(({ id, icon, label, desc, badge }) => (
            <div
              key={id}
              style={{ ...s.navItem, ...(activeTab === id ? s.navItemActive : {}) }}
              onClick={() => setActiveTab(id)}
            >
              <div style={{ ...s.navIconWrap, ...(activeTab === id ? s.navIconWrapActive : {}) }}>
                <i className={`ti ${icon}`} style={{ fontSize: 18 }} />
              </div>
              <div style={{ flex: 1, overflow: 'hidden' }}>
                <div style={s.navLabel}>{label}</div>
                <div style={s.navDesc}>{desc}</div>
              </div>
              {badge && <span style={s.navBadge}>{badge}</span>}
            </div>
          ))}
        </nav>

        <div style={s.sidebarFooter}>
          <button style={s.signOutBtn} onClick={() => supabase.auth.signOut()}>
            <i className="ti ti-logout" style={{ fontSize: 17 }} />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* ── WORKSPACE (70%) ── */}
      <div style={s.rightWorkspace}>

        {/* ── INTERVIEW TAB ── */}
        {activeTab === 'interview' && (
          <div style={s.contentCard}>

            {/* Upload screen */}
            {!currentQuestion && !evaluation && (
              <div style={{ textAlign: 'center', width: '100%' }}>
                <div style={s.pageHeader}>
                  <div style={s.pageBadge}>
                    <i className="ti ti-sparkles" style={{ fontSize: 13 }} /> AI-Powered
                  </div>
                  <h1 style={s.gradientHeading}>Mock Interview Session</h1>
                  <p style={s.subtext}>Upload your résumé and our AI will generate personalised questions from your real experience — then drill deeper on every answer.</p>
                </div>

                <div
                  style={{ ...s.dropzone, ...(dragOver ? s.dropzoneOver : {}) }}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <input ref={fileInputRef} type="file" accept=".pdf" style={{ display: 'none' }} onChange={(e) => handleFile(e.target.files?.[0])} />
                  <div style={s.dzIconWrap}>
                    <i className={`ti ${file ? 'ti-file-check' : 'ti-file-upload'}`} style={{ fontSize: 30, color: '#EA580C' }} />
                  </div>
                  <div style={{ fontWeight: 700, color: '#1F2937', fontSize: 16 }}>
                    {file ? file.name : 'Drag your PDF résumé here'}
                  </div>
                  {!file && <div style={{ fontSize: 14, color: '#9CA3AF' }}>or click to browse files · PDF only</div>}
                  {file && (
                    <div style={s.uploadPill}>
                      <i className="ti ti-circle-check" style={{ fontSize: 14 }} /> Ready to submit
                    </div>
                  )}
                </div>

                <button
                  style={{ ...s.gradientBtn, ...(!file || loading ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}
                  disabled={!file || loading}
                  onClick={handleResumeSubmit}
                >
                  {loading
                    ? <><i className="ti ti-loader-2 spin" style={{ marginRight: 8 }} />Analysing résumé…</>
                    : <><i className="ti ti-player-play" style={{ marginRight: 8 }} />Start Interview Session</>}
                </button>
              </div>
            )}

            {/* Active interview */}
            {currentQuestion && !evaluation && (
              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 22 }}>
                <div style={s.pageHeader}>
                  <div style={s.pageBadge} className="pulse-badge">
                    <span style={s.liveDot} /> Live Session
                  </div>
                  <h1 style={s.gradientHeading}>Live Interview</h1>
                  <div style={s.statRow}>
                    <div style={s.statChip}>
                      <i className="ti ti-message-bolt" style={{ fontSize: 16, color: '#EA580C' }} />
                      <span style={{ fontSize: 14, fontWeight: 600, color: '#EA580C' }}>{totalAsked} asked</span>
                    </div>
                    <div style={s.statChip}>
                      <i className="ti ti-repeat" style={{ fontSize: 16, color: '#3B82F6' }} />
                      <span style={{ fontSize: 14, fontWeight: 600, color: '#3B82F6' }}>Depth {drillDepth}</span>
                    </div>
                  </div>
                </div>

                <div style={s.questionBanner}>
                  <div style={s.questionTag}>
                    <i className={`ti ${drillDepth > 0 ? 'ti-topology-star-3' : 'ti-sparkles'}`} style={{ fontSize: 13 }} />
                    {drillDepth > 0 ? `Follow-up · Depth ${drillDepth}` : 'Primary Question'}
                  </div>
                  <p style={s.questionText}>{currentQuestion}</p>
                </div>

                <div style={s.recorderInterface}>
                  <div style={s.recorderTop}>
                    {!isRecording ? (
                      <button style={s.micBtnIdle} onClick={startRecording} disabled={audioLoading}>
                        <i className="ti ti-microphone" style={{ fontSize: 26 }} />
                      </button>
                    ) : (
                      <button style={s.micBtnRecording} onClick={stopRecording}>
                        <i className="ti ti-player-stop" style={{ fontSize: 24, color: '#fff' }} />
                      </button>
                    )}
                    <p style={{ fontSize: 15, color: '#6B7280', margin: 0, fontWeight: 500 }}>
                      {isRecording
                        ? 'Recording… click stop when done'
                        : audioLoading
                          ? 'Transcribing audio…'
                          : 'Click the mic to record your answer'}
                    </p>
                  </div>

                  {isRecording && (
                    <div style={s.recordingPulse}>
                      <span style={s.pulseDot} />
                      <span style={{ fontSize: 14, color: '#EF4444', fontWeight: 700 }}>Recording</span>
                    </div>
                  )}

                  {currentTranscript && !audioLoading && (
                    <div style={s.transcriptContainer}>
                      <div style={s.transcriptLabel}>
                        <i className="ti ti-file-text" style={{ fontSize: 13 }} /> Transcript
                      </div>
                      <p style={{ margin: '8px 0 0', color: '#374151', fontStyle: 'italic', fontSize: 15, lineHeight: 1.6 }}>
                        "{currentTranscript}"
                      </p>
                    </div>
                  )}
                </div>

                <button
                  style={{ ...s.gradientBtn, ...(!currentTranscript || audioLoading ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}
                  disabled={!currentTranscript || audioLoading}
                  onClick={handleNextTurn}
                >
                  <i className="ti ti-send" style={{ marginRight: 8 }} /> Submit & Continue
                </button>
              </div>
            )}

            {/* Evaluation screen */}
            {evaluation && (
              <div style={{ width: '100%' }}>
                <div style={s.pageHeader}>
                  <div style={s.pageBadge} style={{ background: 'rgba(34,197,94,0.1)', color: '#16A34A', border: '1px solid rgba(34,197,94,0.2)', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 20, marginBottom: 12 }}>
                    <i className="ti ti-trophy" style={{ fontSize: 13 }} /> Session Complete
                  </div>
                  <h1 style={s.gradientHeading}>Session Report</h1>
                  <p style={s.subtext}>Your performance has been evaluated and saved to your history.</p>
                </div>
                <div style={s.evaluationBox}>
                  <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit', fontSize: 15, lineHeight: 1.75, color: '#374151' }}>
                    {evaluation}
                  </pre>
                </div>
                <button style={s.gradientBtn} onClick={reset}>
                  <i className="ti ti-refresh" style={{ marginRight: 8 }} /> Start New Session
                </button>
              </div>
            )}
          </div>
        )}

        {/* ── DASHBOARD TAB ── */}
        {activeTab === 'dashboard' && (
          <div style={s.contentCard}>
            <div style={s.pageHeader}>
              <div style={s.pageBadge}>
                <i className="ti ti-chart-line" style={{ fontSize: 13 }} /> Analytics
              </div>
              <h1 style={s.gradientHeading}>Performance History</h1>
              <p style={s.subtext}>All past sessions synced from the cloud. Track your progress over time.</p>
            </div>

            {dbHistory.length === 0 ? (
              <div style={s.emptyState}>
                <div style={s.emptyIcon}><i className="ti ti-clipboard-list" style={{ fontSize: 32, color: '#EA580C' }} /></div>
                <div style={{ fontWeight: 700, color: '#111827', marginTop: 14, fontSize: 18 }}>No sessions yet</div>
                <div style={{ fontSize: 15, color: '#9CA3AF', marginTop: 6 }}>Complete an interview to see your results here.</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%' }}>
                {dbHistory.map(session => (
                  <div key={session.id} style={s.historyRowCard}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontWeight: 700, color: '#111827', fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                          <i className="ti ti-file-description" style={{ fontSize: 18, color: '#EA580C' }} />
                          {session.resume_name}
                        </div>
                        <div style={{ fontSize: 13, color: '#9CA3AF', marginTop: 4 }}>{session.date}</div>
                      </div>
                      <div style={s.scoreBadge}>{session.score} / 100</div>
                    </div>
                    <details style={{ marginTop: 14 }}>
                      <summary style={{ fontSize: 13, color: '#EA580C', cursor: 'pointer', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <i className="ti ti-chevron-down" style={{ fontSize: 14 }} /> View Evaluation
                      </summary>
                      <div style={s.nestedDetailsBox}>{session.evaluation}</div>
                    </details>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── TIPS TAB ── */}
        {activeTab === 'tips' && (
          <div style={s.contentCard}>
            <div style={s.pageHeader}>
              <div style={s.pageBadge}>
                <i className="ti ti-bulb" style={{ fontSize: 13 }} /> Expert Advice
              </div>
              <h1 style={s.gradientHeading}>Interview Tips</h1>
              <p style={s.subtext}>Non-technical strategies to ace your next panel — virtual or in-person.</p>
            </div>

            <div style={s.tipGrid}>
              {[
                {
                  icon: 'ti-shirt',
                  title: 'Dress Code',
                  tips: [
                    { bold: 'Corporate panels:', text: 'Crisp light-coloured full-sleeve shirt with dark formal trousers.' },
                    { bold: 'Tech startups:', text: 'Smart-casual polo or solid crew neck — fitted and clean.' },
                    { bold: 'Grooming:', text: 'Clean-shaven or neatly trimmed beard.' },
                  ],
                },
                {
                  icon: 'ti-speakerphone',
                  title: 'Communication',
                  tips: [
                    { bold: '2-second rule:', text: 'Pause before speaking to structure your thoughts.' },
                    { bold: 'STAR format:', text: 'Situation → Task → Action → Result for every story.' },
                    { bold: 'Honesty gate:', text: "Admit knowledge gaps cleanly — never guess or bluff." },
                  ],
                },
                {
                  icon: 'ti-device-laptop',
                  title: 'Virtual Panels',
                  tips: [
                    { bold: 'Lighting:', text: 'Face a window or soft ring light — never backlit.' },
                    { bold: 'Eye contact:', text: 'Look at the webcam lens, not the screen.' },
                    { bold: 'Backdrop:', text: 'Clean, neutral background — blur if needed.' },
                  ],
                },
                {
                  icon: 'ti-brain',
                  title: 'Mindset',
                  tips: [
                    { bold: 'Warm up:', text: 'Mock 2–3 questions aloud before the real session.' },
                    { bold: 'Reframe nerves:', text: 'Treat it as a conversation, not an interrogation.' },
                    { bold: 'Close strong:', text: 'Prepare 2–3 thoughtful questions to ask the interviewer.' },
                  ],
                },
              ].map(({ icon, title, tips }) => (
                <div key={title} style={s.tipSubBlock}>
                  <div style={s.tipHead}>
                    <div style={s.tipIconWrap}>
                      <i className={`ti ${icon}`} style={{ fontSize: 20, color: '#EA580C' }} />
                    </div>
                    <span>{title}</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {tips.map(({ bold, text }) => (
                      <div key={bold} style={s.tipRow}>
                        <div style={s.tipDot} />
                        <div style={{ fontSize: 14, color: '#4B5563', lineHeight: 1.65 }}>
                          <strong style={{ color: '#374151', fontWeight: 700 }}>{bold}</strong> {text}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── STYLES ────────────────────────────────────────────────────────────────────
const GRAD = 'linear-gradient(135deg, #FF416C, #FF4B2B)';
const GRAD_LIGHT = 'linear-gradient(135deg, rgba(255,65,108,.1), rgba(255,75,43,.06))';

const s = {
  // Auth
  authWrapper: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F3F4F6', fontFamily: "'Inter', sans-serif" },
  authCard: { background: '#FFFFFF', padding: '48px', borderRadius: '20px', boxShadow: '0 8px 40px rgba(0,0,0,.07)', maxWidth: '460px', width: '100%', border: '1px solid #E5E7EB' },
  authLogoRow: { display: 'flex', alignItems: 'center', gap: 14, marginBottom: 32 },
  authLogoIcon: { width: 52, height: 52, borderRadius: 14, background: GRAD, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  authLogoTitle: { fontSize: 20, fontWeight: 800, color: '#111827', letterSpacing: '-0.02em' },
  authLogoSub: { fontSize: 13, color: '#9CA3AF', fontWeight: 500 },
  authTitle: { fontSize: 26, fontWeight: 800, color: '#111827', margin: '0 0 6px', letterSpacing: '-0.02em' },
  authSubtitle: { fontSize: 15, color: '#9CA3AF', margin: '0 0 28px', lineHeight: 1.5 },
  formGroup: { display: 'flex', flexDirection: 'column', gap: 16 },
  inputWrapper: { position: 'relative', display: 'flex', alignItems: 'center' },
  inputIcon: { position: 'absolute', left: 16, fontSize: 18, color: '#9CA3AF', pointerEvents: 'none' },
  input: { width: '100%', padding: '15px 16px 15px 46px', borderRadius: 12, border: '1.5px solid #E5E7EB', background: '#F9FAFB', color: '#111827', outline: 'none', fontSize: 15, fontFamily: 'inherit', transition: 'border-color .15s' },
  toggleLink: { fontSize: 14, color: '#EA580C', cursor: 'pointer', marginTop: 20, textAlign: 'center', fontWeight: 600 },

  // App shell — 30 / 70 split
  appContainer: { display: 'flex', minHeight: '100vh', background: '#F3F4F6', fontFamily: "'Inter', sans-serif" },

  // Sidebar — 30%
  leftSidebar: {
    width: '30%',
    maxWidth: '340px',
    minWidth: '240px',
    background: '#FFFFFF',
    borderRight: '1px solid #F0F0F0',
    display: 'flex',
    flexDirection: 'column',
    padding: '24px 18px',
    boxSizing: 'border-box',
    flexShrink: 0,
  },
  logoRow: { display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 20, borderBottom: '1px solid #F0F0F0', marginBottom: 18 },
  logoIcon: { width: 42, height: 42, borderRadius: 11, background: GRAD, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  logoTitle: { fontSize: 18, fontWeight: 800, color: '#111827', letterSpacing: '-0.02em' },
  logoSub: { fontSize: 12, color: '#9CA3AF', fontWeight: 500 },

  // Mini stats in sidebar
  sidebarStatsRow: { display: 'flex', background: '#F9FAFB', border: '1px solid #F0F0F0', borderRadius: 14, padding: '14px 0', marginBottom: 18 },
  sidebarStat: { flex: 1, textAlign: 'center' },
  sidebarStatNum: { fontSize: 22, fontWeight: 800, color: '#111827', lineHeight: 1 },
  sidebarStatLabel: { fontSize: 11, color: '#9CA3AF', fontWeight: 600, marginTop: 4, textTransform: 'uppercase', letterSpacing: '.04em' },
  sidebarStatDivider: { width: 1, background: '#F0F0F0', margin: '4px 0' },

  profileSection: { display: 'flex', alignItems: 'center', gap: 12, padding: '16px', background: '#F9FAFB', borderRadius: 14, marginBottom: 20, overflow: 'hidden', border: '1px solid #F0F0F0' },
  avatarCircle: { width: 44, height: 44, borderRadius: '50%', background: GRAD, color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 18, flexShrink: 0 },
  profileName: { fontWeight: 700, color: '#111827', fontSize: 15, textTransform: 'capitalize' },
  profileSub: { fontSize: 12, color: '#9CA3AF', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 },

  navSectionLabel: { fontSize: 11, fontWeight: 700, color: '#C4C4C4', letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 8, paddingLeft: 4 },
  navigationMenu: { display: 'flex', flexDirection: 'column', gap: 4, flexGrow: 1 },
  navItem: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 12, fontSize: 14, color: '#6B7280', fontWeight: 500, cursor: 'pointer', transition: 'all .15s', position: 'relative' },
  navItemActive: { background: GRAD_LIGHT, color: '#EA580C', fontWeight: 700 },
  navIconWrap: { width: 36, height: 36, borderRadius: 9, background: '#F3F4F6', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: '#6B7280', transition: 'all .15s' },
  navIconWrapActive: { background: 'rgba(234,88,12,0.12)', color: '#EA580C' },
  navLabel: { fontSize: 14, fontWeight: 600, lineHeight: 1.2 },
  navDesc: { fontSize: 12, color: '#9CA3AF', marginTop: 2, lineHeight: 1 },
  navBadge: { marginLeft: 'auto', background: GRAD, color: '#fff', fontSize: 10, fontWeight: 700, padding: '3px 9px', borderRadius: 20 },

  sidebarFooter: { marginTop: 12, paddingTop: 14, borderTop: '1px solid #F0F0F0' },
  signOutBtn: { display: 'flex', alignItems: 'center', gap: 10, background: '#FFF5F5', border: '1px solid #FEE2E2', color: '#EF4444', fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: '12px 16px', borderRadius: 12, width: '100%', fontFamily: 'inherit', transition: 'all .15s' },

  // Workspace — 70%
  rightWorkspace: { flex: 1, padding: '32px 36px', display: 'flex', justifyContent: 'center', boxSizing: 'border-box', overflowY: 'auto' },
  contentCard: { background: '#FFFFFF', width: '100%', maxWidth: '860px', padding: '36px', borderRadius: '20px', boxShadow: '0 4px 30px rgba(0,0,0,.04)', border: '1px solid #F0F0F0', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' },

  // Common
  pageHeader: { marginBottom: 28 },
  pageBadge: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#EA580C', background: 'rgba(234,88,12,0.08)', border: '1px solid rgba(234,88,12,0.15)', padding: '5px 14px', borderRadius: 20, marginBottom: 12, letterSpacing: '.02em' },
  gradientHeading: { fontSize: 32, fontWeight: 800, margin: '0 0 8px', letterSpacing: '-0.03em', background: GRAD, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' },
  subtext: { fontSize: 15, color: '#9CA3AF', margin: 0, lineHeight: 1.65 },
  gradientBtn: { background: GRAD, color: '#FFFFFF', border: 'none', borderRadius: 14, padding: '16px 28px', fontSize: 16, fontWeight: 700, cursor: 'pointer', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit', transition: 'opacity .15s' },

  // Upload
  dropzone: { border: '2px dashed #E5E7EB', borderRadius: 16, padding: '52px 28px', cursor: 'pointer', background: '#FAFAFA', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, marginBottom: 22, transition: 'all .2s' },
  dropzoneOver: { borderColor: '#FF416C', background: 'rgba(255,65,108,.02)' },
  dzIconWrap: { width: 68, height: 68, borderRadius: 17, background: GRAD_LIGHT, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  uploadPill: { display: 'inline-flex', alignItems: 'center', gap: 7, background: GRAD_LIGHT, border: '1px solid rgba(255,65,108,.2)', borderRadius: 20, padding: '6px 16px', fontSize: 13, fontWeight: 700, color: '#EA580C', marginTop: 6 },

  // Stats
  statRow: { display: 'flex', gap: 10, marginTop: 10 },
  statChip: { display: 'inline-flex', alignItems: 'center', gap: 7, background: '#F9FAFB', border: '1px solid #F0F0F0', borderRadius: 20, padding: '7px 14px' },

  // Question
  questionBanner: { background: 'linear-gradient(135deg, #FFF7ED, #FFF0E0)', border: '1.5px solid #FFEDD5', borderRadius: 16, padding: '24px 26px' },
  questionTag: { display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 700, color: '#EA580C', letterSpacing: '.06em', textTransform: 'uppercase', marginBottom: 12 },
  questionText: { fontSize: 19, fontWeight: 600, color: '#1F2937', margin: 0, lineHeight: 1.6 },

  // Recorder
  recorderInterface: { border: '1px solid #F0F0F0', borderRadius: 16, padding: '28px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, background: '#FAFAFA' },
  recorderTop: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 },
  micBtnIdle: { width: 72, height: 72, borderRadius: '50%', border: '1.5px solid #E5E7EB', background: '#FFFFFF', fontSize: 26, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#374151', boxShadow: '0 2px 14px rgba(0,0,0,.07)', transition: 'transform .15s' },
  micBtnRecording: { width: 72, height: 72, borderRadius: '50%', border: 'none', background: '#EF4444', fontSize: 24, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 6px 22px rgba(239,68,68,.4)', transition: 'transform .15s' },
  recordingPulse: { display: 'flex', alignItems: 'center', gap: 8 },
  pulseDot: { width: 10, height: 10, borderRadius: '50%', background: '#EF4444', display: 'inline-block', animation: 'pulse 1.2s ease-in-out infinite' },
  liveDot: { display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#EF4444', animation: 'pulse 1.2s ease-in-out infinite' },
  transcriptContainer: { width: '100%', background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 12, padding: '14px 18px' },
  transcriptLabel: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: '#9CA3AF', letterSpacing: '.06em', textTransform: 'uppercase' },

  // Evaluation
  evaluationBox: { background: '#F9FAFB', border: '1px solid #F0F0F0', borderRadius: 16, padding: 26, marginBottom: 22 },

  // Dashboard
  emptyState: { display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '70px 24px', textAlign: 'center' },
  emptyIcon: { width: 72, height: 72, borderRadius: 18, background: GRAD_LIGHT, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  historyRowCard: { background: '#FFFFFF', border: '1px solid #F0F0F0', borderRadius: 16, padding: 22, transition: 'box-shadow .2s' },
  scoreBadge: { background: GRAD_LIGHT, color: '#EA580C', fontWeight: 800, fontSize: 15, padding: '7px 18px', borderRadius: 20, border: '1px solid rgba(255,65,108,.15)', whiteSpace: 'nowrap' },
  nestedDetailsBox: { background: '#F9FAFB', borderRadius: 12, border: '1px solid #F0F0F0', padding: '16px', marginTop: 12, fontSize: 14, color: '#4B5563', lineHeight: 1.7, whiteSpace: 'pre-wrap' },

  // Tips
  tipGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18, width: '100%' },
  tipSubBlock: { background: '#FAFAFA', border: '1px solid #F0F0F0', borderRadius: 16, padding: 22 },
  tipHead: { display: 'flex', alignItems: 'center', gap: 11, fontSize: 16, fontWeight: 700, color: '#111827', marginBottom: 16 },
  tipIconWrap: { width: 38, height: 38, borderRadius: 10, background: GRAD_LIGHT, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  tipRow: { display: 'flex', alignItems: 'flex-start', gap: 10 },
  tipDot: { width: 6, height: 6, borderRadius: '50%', background: GRAD, flexShrink: 0, marginTop: 7 },
};

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
  @import url('https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@latest/tabler-icons.min.css');
  * { box-sizing: border-box; }
  body { margin: 0; background: #F3F4F6; -webkit-font-smoothing: antialiased; font-family: 'Inter', sans-serif; }
  input:focus { border-color: #FF416C !important; outline: none; box-shadow: 0 0 0 3px rgba(255,65,108,.12); }
  button:active { transform: scale(0.98); }
  nav div:hover:not([style*="EA580C"]) { background: #F9FAFB; color: #374151; }
  details summary::-webkit-details-marker { display: none; }
  .spin { animation: spin 1s linear infinite; display: inline-block; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes pulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .5; transform: scale(.85); } }
  button[style*="signOutBtn"]:hover, button:has(.ti-logout):hover { background: #FEE2E2 !important; }
`;