(function () {
  'use strict';

  const READ_KEY = 'bookshelf_read_urls_v1';
  const THEME_KEY = 'bookshelf_theme';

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
    readUrls: loadReadUrls()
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
    } catch {
      // Ignore storage quota errors
    }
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
    } catch {
      // Fall through
    }
    return '#';
  }

  function padEdition(num) {
    return String(num).padStart(3, '0');
  }

  function shortPub(pub) {
    const map = {
      'Anthropic': 'ANTHROPIC',
      'Artificial Lawyer': 'ART. LAWYER',
      'Mills & Reeve': 'MILLS & REEVE',
      'Institute for Government': 'IFG',
      "Wilson's World (Substack)": 'WILSON',
      'The Athletic': 'THE ATHLETIC',
      'The Guardian': 'GUARDIAN',
      'Legaltech Hub': 'LTH',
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

  function renderArticleCard(article) {
    const isRead = state.readUrls.has(article.url);
    const isDeep = article.depth === 'Deep Dive';
    const isSelected = state.selectedArticleId === article.id;
    const href = safeUrl(article.url);
    const takeaways = Array.isArray(article.takeaways) ? article.takeaways : [];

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
          <button
            type="button"
            class="btn-mark ${isRead ? 'is-read' : ''}"
            data-toggle-read="${escapeHtml(article.url)}"
            aria-pressed="${isRead}"
          >
            ${isRead ? '✓ Read — Saved on Shelf' : 'Mark as Read'}
          </button>
        </div>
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
          ${deep.map(renderArticleCard).join('')}
        `;
      }
      if (light.length) {
        html += `
          <div class="group-heading">
            <h2>II. Lighter Reads</h2>
            <span>Perspective, Politics &amp; Tactics</span>
          </div>
          ${light.map(renderArticleCard).join('')}
        `;
      }
    } else {
      html = filtered.map(renderArticleCard).join('');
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
    try {
      const res = await fetch(`data/editions.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.data = await res.json();
      if (!Array.isArray(state.data.editions) || state.data.editions.length === 0) {
        throw new Error('No editions found.');
      }
      renderAll();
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
