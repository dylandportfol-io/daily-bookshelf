(function () {
  'use strict';

  const READ_KEY = 'bookshelf_read_urls_v1';
  const THEME_KEY = 'bookshelf_theme';
  const FEEDBACK_KEY = 'bookshelf_feedback_v1';
  const TOKEN_KEY = 'bookshelf_gh_token_v1';
  const REPO = 'dylandportfol-io/daily-bookshelf';
  const OWNER = 'dylandportfol-io';
  const FEEDBACK_LABEL = 'reader-feedback';

  const PILLAR_FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'agentic-legal-eng', label: 'Agentic AI & Legal Eng' },
    { key: 'in-house-ops', label: 'In-House Legal Ops' },
    { key: 'regulatory-contracts', label: 'Regulatory & Contracts' },
    { key: 'politics', label: 'UK & US Politics' },
    { key: 'man-utd', label: 'Man United' }
  ];

  const state = {
    data: null,
    activeEditionIndex: 0,
    activeFilter: 'all',
    selectedArticleId: null,
    readUrls: loadReadUrls(),
    feedback: loadFeedback(),
    syncToken: loadToken(),
    pendingSyncUrls: new Set(),
    syncErrors: {}
  };

  function loadReadUrls() {
    try {
      const raw = localStorage.getItem(READ_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  }

  function saveReadUrls() {
    try {
      localStorage.setItem(READ_KEY, JSON.stringify([...state.readUrls]));
    } catch {}
  }

  function loadFeedback() {
    try {
      const raw = localStorage.getItem(FEEDBACK_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveFeedback() {
    try {
      localStorage.setItem(FEEDBACK_KEY, JSON.stringify(state.feedback));
    } catch {}
  }

  function loadToken() {
    try {
      return (localStorage.getItem(TOKEN_KEY) || '').trim();
    } catch {
      return '';
    }
  }

  function saveToken(token) {
    state.syncToken = (token || '').trim();
    try {
      if (state.syncToken) {
        localStorage.setItem(TOKEN_KEY, state.syncToken);
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {}
    updateSyncButton();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch {}
    return '#';
  }

  function padEdition(num) {
    return String(num).padStart(3, '0');
  }

  function shortPub(pub) {
    const map = {
      'Anthropic': 'ANTHROPIC',
      'Google DeepMind': 'DEEPMIND',
      'Artificial Lawyer': 'ART. LAWYER',
      'Mills & Reeve': 'MILLS & REEVE',
      'GOV.UK Building Safety Regulator': 'GOV.UK BSR',
      'GOV.UK DSIT': 'GOV.UK DSIT',
      'Institute for Government': 'IFG',
      "Wilson's World (Substack)": 'WILSON',
      'Grace on Football': 'ROBERTSON',
      "Hamel's Blog": 'HAMEL',
      'The Athletic': 'THE ATHLETIC',
      'The Guardian': 'GUARDIAN',
      'Legal Engineering 101': 'LE 101'
    };
    if (map[pub]) return map[pub];
    const clean = String(pub || '').replace(/\([^)]*\)/g, '').trim();
    return clean.length > 12 ? clean.slice(0, 11).trim() + '…' : clean.toUpperCase();
  }

  function shortFocus(focus) {
    if (!focus) return 'Daily Mix';
    return focus.split('—')[0].trim();
  }

  function mergeVote(entry) {
    if (!entry || !entry.url || (entry.vote !== 'up' && entry.vote !== 'down')) return;
    const existing = state.feedback[entry.url];
    const incomingTs = Date.parse(entry.updated_at || '') || 0;
    const existingTs = Date.parse(existing?.updated_at || '') || 0;
    if (!existing || incomingTs >= existingTs) {
      state.feedback[entry.url] = {
        vote: entry.vote,
        note: entry.note || '',
        updated_at: entry.updated_at || new Date().toISOString(),
        synced: Boolean(entry.synced)
      };
    }
  }

  function parseIssueFeedback(body, fallbackDate) {
    if (!body) return null;
    const match = body.match(/<!--\s*FEEDBACK_JSON\s*([\s\S]*?)\s*FEEDBACK_JSON\s*-->/);
    if (!match) return null;
    try {
      const parsed = JSON.parse(match[1].trim());
      if (!parsed || !parsed.url || (parsed.vote !== 'up' && parsed.vote !== 'down')) return null;
      return {
        url: String(parsed.url).trim(),
        vote: parsed.vote,
        note: String(parsed.note || '').trim(),
        updated_at: parsed.updated_at || fallbackDate || '',
        synced: true
      };
    } catch {
      return null;
    }
  }

  async function hydrateRemoteFeedback() {
    // 1. Compiled data/feedback.json (fast, cached with cache-busting)
    try {
      const res = await fetch(`data/feedback.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const compiled = await res.json();
        if (Array.isArray(compiled.all_votes)) {
          compiled.all_votes.forEach((v) => mergeVote({ ...v, synced: true }));
        }
      }
    } catch {}

    // 2. Best-effort live GitHub Issues (owner-only) for cross-device freshness before tomorrow's run
    try {
      const headers = { Accept: 'application/vnd.github+json' };
      if (state.syncToken) headers.Authorization = `Bearer ${state.syncToken}`;
      const res = await fetch(
        `https://api.github.com/repos/${REPO}/issues?labels=${FEEDBACK_LABEL}&creator=${OWNER}&state=all&per_page=100`,
        { headers }
      );
      if (res.ok) {
        const issues = await res.json();
        if (Array.isArray(issues)) {
          issues
            .filter((iss) => !iss.pull_request && (iss.user?.login || '').toLowerCase() === OWNER.toLowerCase())
            .forEach((iss) => {
              const parsed = parseIssueFeedback(iss.body, iss.created_at);
              if (parsed) mergeVote(parsed);
            });
        }
      }
    } catch {}

    saveFeedback();
  }

  function buildFeedbackPayload(article, edition, vote, note) {
    const updatedAt = new Date().toISOString();
    const record = {
      url: article.url,
      vote,
      note: (note || '').trim().slice(0, 280),
      title: article.title,
      author: article.author,
      publication: article.publication,
      pillar_key: article.pillar_key,
      pillar: article.pillar,
      edition_date: edition?.date || '',
      updated_at: updatedAt
    };
    const labelText = vote === 'up' ? '👍 More like this' : '👎 Less like this';
    const issueTitle = `[${vote === 'up' ? '👍' : '👎'}] ${article.title}`.slice(0, 120);
    const issueBody = [
      `Reading feedback for **The Daily Bookshelf** (${edition?.date || 'Archive'}).`,
      '',
      `- **Vote:** ${labelText}`,
      `- **Publication:** ${article.publication}`,
      `- **Author:** ${article.author}`,
      `- **URL:** ${article.url}`,
      record.note ? `- **Note:** ${record.note}` : '',
      '',
      '<!-- FEEDBACK_JSON',
      JSON.stringify(record, null, 2),
      'FEEDBACK_JSON -->'
    ]
      .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
      .join('\n');

    return { record, issueTitle, issueBody };
  }

  function buildGithubIssueUrl(article, edition, vote, note) {
    const { issueTitle, issueBody } = buildFeedbackPayload(article, edition, vote, note);
    const params = new URLSearchParams({
      labels: FEEDBACK_LABEL,
      title: issueTitle,
      body: issueBody
    });
    return `https://github.com/${REPO}/issues/new?${params.toString()}`;
  }

  async function postFeedbackIssue(article, edition, vote, note) {
    if (!state.syncToken) return false;
    state.pendingSyncUrls.add(article.url);
    delete state.syncErrors[article.url];
    renderReadings();

    const { record, issueTitle, issueBody } = buildFeedbackPayload(article, edition, vote, note);
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${state.syncToken}`
        },
        body: JSON.stringify({
          title: issueTitle,
          body: issueBody,
          labels: [FEEDBACK_LABEL]
        })
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`HTTP ${res.status}${errBody.includes('Bad credentials') ? ' (invalid token)' : ''}`);
      }
      state.feedback[article.url] = {
        vote: record.vote,
        note: record.note,
        updated_at: record.updated_at,
        synced: true
      };
      saveFeedback();
      return true;
    } catch (err) {
      state.syncErrors[article.url] = err.message || 'Sync failed';
      return false;
    } finally {
      state.pendingSyncUrls.delete(article.url);
      renderReadings();
    }
  }

  function initThemeControls() {
    const current = document.documentElement.getAttribute('data-theme') || 'paper';
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      const opt = btn.getAttribute('data-theme-option');
      btn.classList.toggle('is-active', opt === current);
      btn.addEventListener('click', () => {
        document.documentElement.setAttribute('data-theme', opt);
        document.querySelectorAll('.theme-btn').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-theme-option') === opt);
        });
        try {
          localStorage.setItem(THEME_KEY, opt);
        } catch {}
      });
    });
  }

  function updateSyncButton() {
    const btn = document.getElementById('sync-btn');
    const label = document.getElementById('sync-btn-label');
    const disconnect = document.getElementById('sync-disconnect-btn');
    if (!btn || !label) return;
    const connected = Boolean(state.syncToken);
    btn.classList.toggle('is-connected', connected);
    label.textContent = connected ? 'Synced' : 'Sync';
    if (disconnect) disconnect.hidden = !connected;
  }

  function openSyncModal() {
    const modal = document.getElementById('sync-modal');
    const input = document.getElementById('sync-token-input');
    const msg = document.getElementById('sync-status-msg');
    if (!modal) return;
    if (input) input.value = state.syncToken || '';
    if (msg) msg.textContent = state.syncToken ? 'Connected — votes save silently in-page.' : '';
    updateSyncButton();
    modal.hidden = false;
  }

  function closeSyncModal() {
    const modal = document.getElementById('sync-modal');
    if (modal) modal.hidden = true;
  }

  function initSyncModal() {
    const btn = document.getElementById('sync-btn');
    const modal = document.getElementById('sync-modal');
    const closeBtn = document.getElementById('sync-modal-close');
    const saveBtn = document.getElementById('sync-save-btn');
    const disconnectBtn = document.getElementById('sync-disconnect-btn');
    const input = document.getElementById('sync-token-input');
    const msg = document.getElementById('sync-status-msg');

    updateSyncButton();
    btn?.addEventListener('click', openSyncModal);
    closeBtn?.addEventListener('click', closeSyncModal);
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) closeSyncModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && !modal.hidden) closeSyncModal();
    });

    saveBtn?.addEventListener('click', async () => {
      const candidate = (input?.value || '').trim();
      if (!candidate) {
        if (msg) msg.textContent = 'Paste a fine-grained GitHub token first.';
        return;
      }
      if (msg) msg.textContent = 'Checking token access…';
      try {
        const res = await fetch(`https://api.github.com/repos/${REPO}`, {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${candidate}`
          }
        });
        if (!res.ok) {
          throw new Error(`GitHub returned HTTP ${res.status}. Check token scope & expiry.`);
        }
        saveToken(candidate);
        if (msg) msg.textContent = '✓ Connected! Votes now save silently to GitHub.';
        renderReadings();
      } catch (err) {
        if (msg) msg.textContent = err.message || 'Could not verify token.';
      }
    });

    disconnectBtn?.addEventListener('click', () => {
      saveToken('');
      if (input) input.value = '';
      if (msg) msg.textContent = 'Disconnected. Pre-filled GitHub link mode is active.';
      renderReadings();
    });
  }

  function getActiveEdition() {
    return state.data?.editions?.[state.activeEditionIndex] || null;
  }

  function renderEditionSelect() {
    const select = document.getElementById('edition-select');
    if (!select || !state.data) return;

    select.innerHTML = state.data.editions
      .map(
        (ed, idx) =>
          `<option value="${idx}" ${idx === state.activeEditionIndex ? 'selected' : ''}>№ ${padEdition(ed.edition_number)} · ${escapeHtml(ed.date)}</option>`
      )
      .join('');

    select.onchange = (e) => {
      state.activeEditionIndex = Number(e.target.value) || 0;
      state.activeFilter = 'all';
      state.selectedArticleId = null;
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
  }

  function renderHeaderMeta() {
    const ed = getActiveEdition();
    if (!ed) return;

    document.getElementById('edition-badge').textContent = `EDITION № ${padEdition(ed.edition_number)}`;
    document.getElementById('edition-date').textContent = ed.display_date || ed.date;

    const totalMins = ed.articles.reduce((sum, a) => sum + (Number(a.read_time_mins) || 0), 0);
    const readCount = ed.articles.filter((a) => state.readUrls.has(a.url)).length;

    document.getElementById('meta-read-time').textContent = `${totalMins} min total`;
    document.getElementById('meta-focus').textContent = `Focus: ${shortFocus(ed.regulatory_focus)}`;
    document.getElementById('meta-progress').textContent = `${readCount} / ${ed.articles.length} read`;

    const noteEl = document.getElementById('editors-note');
    if (noteEl) noteEl.textContent = ed.editors_note || '';
  }

  function renderBookshelf() {
    const row = document.getElementById('books-row');
    const ed = getActiveEdition();
    if (!row || !ed) return;

    const spinesHtml = ed.articles
      .map((article, idx) => {
        const isDeep = article.depth === 'Deep Dive';
        const isRead = state.readUrls.has(article.url);
        const isSelected = state.selectedArticleId === article.id;
        const spineTitle = article.spine_short_title || article.title;

        return `
          <button
            type="button"
            role="listitem"
            class="book-spine ${isDeep ? 'is-deep' : 'is-light'} ${isRead ? 'is-read' : ''} ${isSelected ? 'is-selected' : ''}"
            style="--spine-color: ${escapeHtml(article.spine_color || '#234238')};"
            data-article-id="${escapeHtml(article.id)}"
            title="${escapeHtml(article.title)} — ${escapeHtml(article.publication)} (${article.read_time_mins} min)"
            aria-label="Volume ${idx + 1}: ${escapeHtml(article.title)} (${escapeHtml(article.depth)}${isRead ? ', Read' : ''})"
          >
            <span class="spine-ribbon" aria-hidden="true"></span>
            <span class="spine-top-meta">
              <span class="spine-num">${String(idx + 1).padStart(2, '0')}</span>
              <span class="spine-band" aria-hidden="true"></span>
            </span>
            <span class="spine-title">${escapeHtml(spineTitle)}</span>
            <span class="spine-bottom-meta">
              <span class="spine-band" aria-hidden="true"></span>
              <span class="spine-pub">${escapeHtml(shortPub(article.publication))}</span>
            </span>
          </button>
        `;
      })
      .join('');

    row.innerHTML = `<div class="bookend bookend-left" aria-hidden="true"></div>${spinesHtml}<div class="bookend bookend-right" aria-hidden="true"></div>`;

    row.querySelectorAll('.book-spine').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-article-id');
        state.selectedArticleId = id;
        if (state.activeFilter !== 'all') {
          state.activeFilter = 'all';
        }
        renderFilters();
        renderBookshelf();
        renderReadings();

        const target = document.getElementById(`card-${id}`);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add('is-highlighted');
          window.setTimeout(() => {
            target.classList.remove('is-highlighted');
          }, 2200);
        }
      });
    });
  }

  function renderFilters() {
    const container = document.getElementById('pillar-filters');
    const ed = getActiveEdition();
    if (!container || !ed) return;

    container.innerHTML = PILLAR_FILTERS.map((f) => {
      const count = f.key === 'all' ? ed.articles.length : ed.articles.filter((a) => a.pillar_key === f.key).length;
      if (f.key !== 'all' && count === 0) return '';
      const active = state.activeFilter === f.key;
      return `
        <button
          type="button"
          role="tab"
          aria-selected="${active}"
          class="filter-pill ${active ? 'is-active' : ''}"
          data-filter="${escapeHtml(f.key)}"
        >
          ${escapeHtml(f.label)} (${count})
        </button>
      `;
    }).join('');

    container.querySelectorAll('.filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        state.activeFilter = pill.getAttribute('data-filter') || 'all';
        renderFilters();
        renderReadings();
      });
    });
  }

  function accessBadgeClass(access) {
    const lower = String(access || '').toLowerCase();
    if (lower.includes('open')) return 'badge-access-open';
    if (lower.includes('paywall') || lower.includes('substack') || lower.includes('sub')) return 'badge-access-gated';
    return '';
  }

  function renderFeedbackDrawer(article, edition) {
    const fb = state.feedback[article.url];
    if (!fb || !fb.vote) return '';
    const isPending = state.pendingSyncUrls.has(article.url);
    const errMsg = state.syncErrors[article.url];
    const hasToken = Boolean(state.syncToken);
    const issueHref = buildGithubIssueUrl(article, edition, fb.vote, fb.note);

    let statusText = 'Saved locally — click Send to sync for tomorrow’s shelf';
    let statusClass = 'feedback-status';
    if (isPending) {
      statusText = 'Syncing to GitHub…';
    } else if (errMsg) {
      statusText = `Sync issue: ${errMsg}`;
    } else if (fb.synced) {
      statusText = '✓ Synced for tomorrow’s and future weeks’ shelves';
      statusClass = 'feedback-status is-synced';
    }

    const actionHtml = hasToken
      ? `<button type="button" class="btn-feedback-action" data-save-note="${escapeHtml(article.url)}">${isPending ? 'Saving…' : 'Save Note'}</button>`
      : `<a class="btn-feedback-action" data-gh-link="${escapeHtml(article.url)}" href="${escapeHtml(issueHref)}" target="_blank" rel="noopener noreferrer">Send to Shelf via GitHub ↗</a>`;

    const helperLink = hasToken
      ? ''
      : `<button type="button" class="feedback-sync-link" data-open-sync>Enable 1-click silent sync</button>`;

    return `
      <div class="feedback-drawer" data-feedback-drawer="${escapeHtml(article.url)}">
        <div class="feedback-note-row">
          <input
            type="text"
            class="feedback-note-input"
            maxlength="280"
            data-note-input="${escapeHtml(article.url)}"
            value="${escapeHtml(fb.note || '')}"
            placeholder="${fb.vote === 'up' ? 'Optional: what worked well here? (e.g. great technical depth)' : 'Optional: why skip pieces like this? (e.g. too newsy / off-topic)'}"
            aria-label="Optional reading feedback note"
          />
          ${actionHtml}
        </div>
        <div class="feedback-meta-row">
          <span class="${statusClass}">${escapeHtml(statusText)}</span>
          ${helperLink}
        </div>
      </div>
    `;
  }

  function renderArticleCard(article, edition) {
    const isRead = state.readUrls.has(article.url);
    const isDeep = article.depth === 'Deep Dive';
    const isSelected = state.selectedArticleId === article.id;
    const href = safeUrl(article.url);
    const takeaways = Array.isArray(article.takeaways) ? article.takeaways : [];
    const fb = state.feedback[article.url];
    const upActive = fb?.vote === 'up';
    const downActive = fb?.vote === 'down';

    return `
      <article
        id="card-${escapeHtml(article.id)}"
        class="reading-card ${isRead ? 'is-read' : ''} ${isSelected ? 'is-highlighted' : ''}"
        style="--spine-color: ${escapeHtml(article.spine_color || '#234238')};"
      >
        <div class="card-topline">
          <span class="card-pillar">
            <span class="pillar-swatch" aria-hidden="true"></span>
            ${escapeHtml(article.pillar)}
          </span>
          <div class="card-badges">
            <span class="badge ${isDeep ? 'badge-deep' : ''}">${escapeHtml(article.depth)}</span>
            <span class="badge">${escapeHtml(article.read_time_mins)} min</span>
            <span class="badge ${accessBadgeClass(article.access)}">${escapeHtml(article.access)}</span>
          </div>
        </div>

        <h3 class="card-title">
          <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(article.title)}</a>
        </h3>

        <p class="card-byline">
          <strong>${escapeHtml(article.author)}</strong> · ${escapeHtml(article.publication)}${article.published_date ? ` · ${escapeHtml(article.published_date)}` : ''}
        </p>

        <div class="why-box">
          <span class="section-micro-label">Why You Should Read This</span>
          <p class="why-text">${escapeHtml(article.why_read)}</p>
        </div>

        ${
          takeaways.length
            ? `
          <div class="takeaways-block">
            <span class="section-micro-label">What You’ll Get Out of It</span>
            <ul class="takeaways-list">
              ${takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
            </ul>
          </div>
        `
            : ''
        }

        <div class="card-actions">
          <a class="btn-read" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
            Read Piece <span aria-hidden="true">↗</span>
          </a>

          <div class="card-actions-right">
            <div class="card-feedback-controls" role="group" aria-label="Rate this article">
              <button
                type="button"
                class="btn-thumb btn-thumb-up ${upActive ? 'is-active' : ''}"
                data-vote-url="${escapeHtml(article.url)}"
                data-vote-val="up"
                aria-pressed="${upActive}"
                title="More like this"
              >
                <span aria-hidden="true">👍</span>
              </button>
              <button
                type="button"
                class="btn-thumb btn-thumb-down ${downActive ? 'is-active' : ''}"
                data-vote-url="${escapeHtml(article.url)}"
                data-vote-val="down"
                aria-pressed="${downActive}"
                title="Less like this"
              >
                <span aria-hidden="true">👎</span>
              </button>
            </div>

            <button
              type="button"
              class="btn-mark ${isRead ? 'is-read' : ''}"
              data-toggle-read="${escapeHtml(article.url)}"
              aria-pressed="${isRead}"
            >
              ${isRead ? '✓ Read' : 'Mark as Read'}
            </button>
          </div>
        </div>

        ${renderFeedbackDrawer(article, edition)}
      </article>
    `;
  }

  function renderReadings() {
    const container = document.getElementById('readings-container');
    const ed = getActiveEdition();
    if (!container || !ed) return;

    const filtered =
      state.activeFilter === 'all'
        ? ed.articles
        : ed.articles.filter((a) => a.pillar_key === state.activeFilter);

    const byUrl = new Map(ed.articles.map((a) => [a.url, a]));

    let html = '';
    if (state.activeFilter === 'all') {
      const deep = filtered.filter((a) => a.depth === 'Deep Dive');
      const light = filtered.filter((a) => a.depth !== 'Deep Dive');

      if (deep.length) {
        html += `
          <div class="group-heading">
            <h2>I. Deep Dives</h2>
            <span>Heavier Reads · Core Craft &amp; Regulation</span>
          </div>
          ${deep.map((a) => renderArticleCard(a, ed)).join('')}
        `;
      }
      if (light.length) {
        html += `
          <div class="group-heading">
            <h2>II. Lighter Reads</h2>
            <span>Perspective, Politics &amp; Tactics</span>
          </div>
          ${light.map((a) => renderArticleCard(a, ed)).join('')}
        `;
      }
    } else {
      html = filtered.map((a) => renderArticleCard(a, ed)).join('');
    }

    container.innerHTML = html || `<div class="loading-state">No volumes match this filter for today’s edition.</div>`;

    container.querySelectorAll('[data-toggle-read]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-toggle-read');
        if (!url) return;
        if (state.readUrls.has(url)) {
          state.readUrls.delete(url);
        } else {
          state.readUrls.add(url);
        }
        saveReadUrls();
        renderHeaderMeta();
        renderBookshelf();
        renderReadings();
      });
    });

    container.querySelectorAll('[data-vote-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-vote-url');
        const vote = btn.getAttribute('data-vote-val');
        const article = byUrl.get(url);
        if (!article || (vote !== 'up' && vote !== 'down')) return;

        const existingNote = state.feedback[url]?.note || '';
        state.feedback[url] = {
          vote,
          note: existingNote,
          updated_at: new Date().toISOString(),
          synced: false
        };
        saveFeedback();
        renderReadings();

        if (state.syncToken) {
          postFeedbackIssue(article, ed, vote, existingNote);
        }
      });
    });

    container.querySelectorAll('[data-note-input]').forEach((input) => {
      input.addEventListener('input', () => {
        const url = input.getAttribute('data-note-input');
        const article = byUrl.get(url);
        if (!article || !state.feedback[url]) return;
        state.feedback[url].note = input.value;
        state.feedback[url].updated_at = new Date().toISOString();
        state.feedback[url].synced = false;
        saveFeedback();

        const ghLink = container.querySelector(`[data-gh-link="${CSS.escape(url)}"]`);
        if (ghLink) {
          ghLink.setAttribute('href', buildGithubIssueUrl(article, ed, state.feedback[url].vote, input.value));
        }
      });
    });

    container.querySelectorAll('[data-save-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-save-note');
        const article = byUrl.get(url);
        const fb = state.feedback[url];
        if (!article || !fb) return;
        postFeedbackIssue(article, ed, fb.vote, fb.note);
      });
    });

    container.querySelectorAll('[data-open-sync]').forEach((btn) => {
      btn.addEventListener('click', openSyncModal);
    });
  }

  function renderArchiveFooter() {
    const list = document.getElementById('archive-list');
    const updatedLabel = document.getElementById('last-updated-label');
    if (!list || !state.data) return;

    list.innerHTML = state.data.editions
      .map(
        (ed, idx) => `
        <button type="button" class="archive-item ${idx === state.activeEditionIndex ? 'is-active' : ''}" data-edition-idx="${idx}">
          <span>№ ${padEdition(ed.edition_number)} — ${escapeHtml(ed.regulatory_focus || 'Daily Edition')}</span>
          <span class="archive-item-meta">${escapeHtml(ed.date)}</span>
        </button>
      `
      )
      .join('');

    list.querySelectorAll('[data-edition-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeEditionIndex = Number(btn.getAttribute('data-edition-idx')) || 0;
        state.activeFilter = 'all';
        state.selectedArticleId = null;
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    if (updatedLabel && state.data.last_updated) {
      const dt = new Date(state.data.last_updated);
      const formatted = Number.isNaN(dt.getTime())
        ? state.data.last_updated
        : dt.toLocaleString('en-GB', {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: 'Europe/London'
          }) + ' London';
      updatedLabel.textContent = `Last shelf refresh: ${formatted}`;
    }
  }

  function renderAll() {
    renderEditionSelect();
    renderHeaderMeta();
    renderBookshelf();
    renderFilters();
    renderReadings();
    renderArchiveFooter();
  }

  async function boot() {
    initThemeControls();
    initSyncModal();
    try {
      const res = await fetch(`data/editions.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.data = await res.json();
      if (!Array.isArray(state.data.editions) || state.data.editions.length === 0) {
        throw new Error('No editions found.');
      }
      renderAll();
      hydrateRemoteFeedback().then(() => {
        renderReadings();
      });
    } catch (err) {
      const container = document.getElementById('readings-container');
      if (container) {
        container.innerHTML = `<div class="loading-state">Could not load today’s bookshelf (${escapeHtml(err.message)}). Please refresh in a moment.</div>`;
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
