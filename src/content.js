(function () {
    'use strict';
  
    /**
     * "Hidden" panels on SPAs: rely on computed style only. Avoid checkVisibility() — it false-negatives
     * real job panels (inert subtrees, content-visibility, overflow tricks) so extraction stays empty
     * until a full reload remounts the DOM.
     */
    function elementIsHiddenForExtraction(el) {
      if (!el || !(el instanceof Element)) return true;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return true;
      if (Number.parseFloat(st.opacity) === 0) return true;
      if (el.getAttribute('aria-hidden') === 'true') return true;
      if (el.hasAttribute('hidden')) return true;
      return false;
    }
  
    /** Layout signal: some panels report 0×0 getBoundingClientRect but still have offset sizes. */
    function elementHasLayout(el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return true;
      return (el.offsetWidth > 0 && el.offsetHeight > 0) || (el.clientWidth > 0 && el.clientHeight > 0);
    }
  
    function elementIsVisible(el) {
      return !elementIsHiddenForExtraction(el) && elementHasLayout(el);
    }
  
    function cleanText(text = '') {
      return text
        .replace(/\u00A0/g, ' ')
        .replace(/\t/g, ' ')
        .replace(/\r/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ ]{2,}/g, ' ')
        .trim();
    }
  
    function querySelectorAllDeep(root, selector) {
      try {
        const acc = [...root.querySelectorAll(selector)];
        root.querySelectorAll('*').forEach((host) => {
          if (host.shadowRoot) {
            acc.push(...querySelectorAllDeep(host.shadowRoot, selector));
          }
        });
        return acc;
      } catch {
        return [];
      }
    }
  
    /** Prefer visible layout; if nothing qualifies, allow any non-hidden node (SPA edge cases). */
    function rankedTextNodesForSelector(selector, root, useDeep) {
      const list = useDeep
        ? querySelectorAllDeep(root, selector)
        : [...root.querySelectorAll(selector)];
      const ok = list.filter(el => !elementIsHiddenForExtraction(el));
      const laidOut = ok.filter(elementHasLayout);
      const pool = laidOut.length > 0 ? laidOut : ok;
      return pool.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0));
    }
  
    function getTextFromSelectors(selectors, minLen = 50, root = document, useDeep = false) {
      for (const selector of selectors) {
        const pool = rankedTextNodesForSelector(selector, root, useDeep);
        for (const el of pool) {
          if (el.innerText && el.innerText.trim().length >= minLen) {
            return cleanText(el.innerText);
          }
        }
      }
      return '';
    }
  
    function getFirstMatch(selectors, root = document, useDeep = false) {
      for (const selector of selectors) {
        const pool = rankedTextNodesForSelector(selector, root, useDeep);
        for (const el of pool) {
          if (el.innerText && el.innerText.trim().length > 0) {
            return cleanText(el.innerText);
          }
        }
      }
      return '';
    }
  
    function getFirstMatchShallowDeep(selectors, root = document) {
      const a = getFirstMatch(selectors, root, false);
      if (a) return a;
      return getFirstMatch(selectors, root, true) || getFirstMatch(selectors, document, true);
    }
  
    function getTextShallowDeep(selectors, minLen = 50, root = document) {
      let t = getTextFromSelectors(selectors, minLen, root, false);
      if (t) return t;
      t = getTextFromSelectors(selectors, minLen, root, true);
      if (t) return t;
      return getTextFromSelectors(selectors, minLen, document, true);
    }
  
    function linkedInFocusJobId() {
      try {
        const p = new URLSearchParams(window.location.search);
        const q = p.get('currentJobId') || p.get('jobId');
        if (q) return q;
        const m = window.location.pathname.match(/\/jobs\/(?:view|collections\/[^/]+)\/(\d+)/i);
        if (m) return m[1];
        return '';
      } catch {
        return '';
      }
    }
  
    /**
     * Collections + ?currentJobId=… leave several detail shells in the DOM; the first
     * [class*="job-details"] match is often the wrong column until a full reload.
     * Prefer the container that already holds description text (re-evaluated each poll).
     */
    function pickLinkedInDetailRoot() {
      const jobId = linkedInFocusJobId();
      const containerSelectors = [
        '.jobs-search__job-details',
        '.jobs-details__main-content',
        '.scaffold-layout__detail',
        '[data-view-name="job-details"]',
        '.jobs-unified-layout__details',
        // Side panel selectors for LinkedIn search results and newer layouts
        '.jobs-search__right-rail',
        '.jobs-search-two-pane__right',
        '.jobs-search-two-pane-v2__right',
        '.jobs-search__right-rail .jobs-details',
        '.jobs-search-two-pane__right .jobs-details',
        '.jobs-search__right-rail .jobs-description',
        '.jobs-search-two-pane__right .jobs-description',
        '.jobs-search-two-pane__right .jobs-unified-top-card',
        '.jobs-search__right-rail .jobs-unified-top-card',
        '.jobs-search-two-pane__right .jobs-unified-layout__detail',
        '.jobs-search__right-rail .jobs-unified-layout__detail',
        // Additional selectors for various detail layouts
        '.jobs-details__content',
        '.jobs-unified-top-card__content',
        '.jobs-unified-top-card__container',
        '.jobs-unified-layout__detail',
        '.jobs-details-content'
      ];
  
      const candidateSet = new Set();
      for (const sel of containerSelectors) {
        document.querySelectorAll(sel).forEach((el) => {
          if (el instanceof Element) candidateSet.add(el);
        });
      }
  
      if (jobId) {
        const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(jobId) : jobId;
        document.querySelectorAll(`[data-job-id="${safeId}"]`).forEach((hit) => {
          const up =
            hit.closest('.jobs-search__job-details') ||
            hit.closest('.jobs-details__main-content') ||
            hit.closest('.scaffold-layout__detail') ||
            hit.closest('.jobs-unified-layout__details') ||
            hit.closest('main');
          if (up) candidateSet.add(up);
        });
      }
  
      const candidates = [...candidateSet].filter(
        (el) => el instanceof Element && !elementIsHiddenForExtraction(el)
      );
  
      const descSels = [
        '.jobs-description__content',
        '.jobs-description',
        '#job-details',
        '.jobs-box__html-content'
      ];
  
      let bestEl = null;
      let bestScore = -1;
      for (const el of candidates) {
        const snippet = getTextFromSelectors(descSels, 40, el, false);
        const score = snippet.length;
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }
  
      if (bestEl && bestScore >= 40) return bestEl;
  
      return (
        document.querySelector('.jobs-search__job-details') ||
        document.querySelector('.jobs-details__main-content') ||
        document.querySelector('.scaffold-layout__detail') ||
        document
      );
    }
  
    // ─── LinkedIn ───────────────────────────────────────────────
    function extractLinkedIn() {
      const root = pickLinkedInDetailRoot();
  
      const title = getFirstMatchShallowDeep(
        [
          '.job-details-jobs-unified-top-card__job-title h1',
          '.jobs-unified-top-card__job-title',
          '.t-24.job-details-jobs-unified-top-card__job-title',
          'h1'
        ],
        root
      );
  
      const company = getFirstMatchShallowDeep(
        [
          '.job-details-jobs-unified-top-card__company-name a',
          '.jobs-unified-top-card__company-name a',
          '.job-details-jobs-unified-top-card__company-name',
          '.jobs-unified-top-card__company-name'
        ],
        root
      );
  
      const location = getFirstMatchShallowDeep(
        [
          '.job-details-jobs-unified-top-card__bullet',
          '.jobs-unified-top-card__bullet',
          '.job-details-jobs-unified-top-card__workplace-type'
        ],
        root
      );
  
      const description = getTextShallowDeep(
        [
          '.jobs-description__content',
          '.jobs-description',
          '#job-details',
          '.jobs-box__html-content',
          '[class*="jobs-description"]',
          'article.jobs-description'
        ],
        50,
        root
      );
  
      const metadata = {};
      const insightsList = document.querySelectorAll('.job-details-jobs-unified-top-card__job-insight');
      insightsList.forEach(insight => {
        const text = cleanText(insight.innerText);
        if (text.toLowerCase().includes('remote') || text.toLowerCase().includes('on-site') || text.toLowerCase().includes('hybrid')) {
          metadata.workType = text;
        }
        if (text.toLowerCase().includes('employee')) {
          metadata.employeeCount = text;
        }
      });
  
      return {
        site: 'linkedin',
        title,
        company,
        location,
        description,
        metadata,
        url: window.location.href,
        extractedAt: new Date().toISOString()
      };
    }
  
    // ─── Indeed ─────────────────────────────────────────────────
    function extractIndeed() {
      const root =
        document.querySelector('#jobsearch-ViewjobPaneWrapper') ||
        document.querySelector('[class*="ViewjobPaneWrapper"]') ||
        document.querySelector('.jobsearch-JobComponent') ||
        document;
  
      const title = getFirstMatchShallowDeep(
        [
          '.jobsearch-JobInfoHeader-title',
          'h1[data-testid="jobsearch-JobInfoHeader-title"]',
          '.icl-u-xs-mb--xs.icl-u-xs-mt--none h1',
          'h1.jobsearch-JobInfoHeader-title',
          '.jobTitle',
          'h1'
        ],
        root
      );
  
      const company = getFirstMatchShallowDeep(
        [
          '[data-testid="inlineHeader-companyName"] a',
          '[data-testid="inlineHeader-companyName"]',
          '.jobsearch-InlineCompanyRating a',
          '.jobsearch-InlineCompanyRating div',
          '.css-1saizt3.e1wnkr790',
          '[data-company-name]'
        ],
        root
      );
  
      const location = getFirstMatchShallowDeep(
        [
          '[data-testid="inlineHeader-companyLocation"]',
          '[data-testid="job-location"]',
          '.jobsearch-JobInfoHeader-subtitle .css-6z8o9s',
          '.jobsearch-CompanyInfoWithoutHeaderImage div:nth-child(2)'
        ],
        root
      );
  
      const salary = getFirstMatchShallowDeep(
        [
          '#salaryInfoAndJobType',
          '.jobsearch-JobMetadataHeader-item',
          '[data-testid="attribute_snippet_testid"]',
          '.salary-snippet-container'
        ],
        root
      );
  
      const description = getTextShallowDeep(
        [
          '#jobDescriptionText',
          '.jobsearch-JobComponent-description',
          '.jobsearch-jobDescriptionText',
          '[data-testid="jobDescriptionText"]',
          '.job-description',
          '#jobDescription'
        ],
        50,
        root
      );
  
      return {
        site: 'indeed',
        title,
        company,
        location,
        salary,
        description,
        url: window.location.href,
        extractedAt: new Date().toISOString()
      };
    }
  
    // ─── Naukri ─────────────────────────────────────────────────
    function extractNaukri() {
      const title = getFirstMatch([
        '.jd-header-title',
        'h1.jd-header-title',
        '.styles_jd-header-title__rZwM1',
        'h1'
      ]);
  
      const company = getFirstMatch([
        '.jd-header-comp-name a',
        '.styles_jd-header-comp-name__MvqAI a',
        '.jd-header-comp-name',
        'a.comp-name'
      ]);
  
      const location = getFirstMatch([
        '.locWd498',
        '.location .loc',
        '.ni-job-tuple-icon.ni-job-tuple-icon-srp-location + span',
        '.loc_tru.loc'
      ]);
  
      const experience = getFirstMatch([
        '.exp_tru.exp',
        '.styles_jhc__exp__k_giM',
        '.ni-job-tuple-icon.ni-job-tuple-icon-srp-experience + span'
      ]);
  
      const salary = getFirstMatch([
        '.sal_tru.sal',
        '.styles_jhc__salary__jdfEC',
        '.ni-job-tuple-icon.ni-job-tuple-icon-srp-rupee + span'
      ]);
  
      const description = getTextFromSelectors([
        '.styles_JDC__dang-inner-html__h0K4t',
        '.dang-inner-html',
        '.job-desc',
        '.jd-desc.job-description-container',
        '#job-description',
        '.other-details .dang-inner-html'
      ]);
  
      const skills = [];
      document.querySelectorAll('.chip_chip, .styles_chip__7YCfG, .key-skill .chip').forEach(el => {
        const text = cleanText(el.innerText);
        if (text) skills.push(text);
      });
  
      return {
        site: 'naukri',
        title,
        company,
        location,
        experience,
        salary,
        description,
        skills,
        url: window.location.href,
        extractedAt: new Date().toISOString()
      };
    }
  
    // ─── Wellfound (formerly AngelList) ────────────────────────
    function extractWellfound() {
      const slideIn =
        [...document.querySelectorAll('[data-test="JobListingSlideIn"]')].find(elementIsVisible) ||
        [...document.querySelectorAll('[data-test="DiscoverModal"]')].find(elementIsVisible);
  
      const dialog =
        slideIn ||
        [...document.querySelectorAll('div.ReactModal__Content[role="dialog"]')].find(elementIsVisible) ||
        [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].find(elementIsVisible);
  
      const root = dialog || document;
  
      let descEl =
        [...(slideIn?.querySelectorAll('#job-description') || [])].find(elementIsVisible) ||
        [...document.querySelectorAll('#job-description')].find(elementIsVisible);
  
      if (!descEl) {
        const fallbacks = [
          '.styles_description__xjvTf',
          '[class*="styles_description__"]',
          '#job-description'
        ];
        for (const sel of fallbacks) {
          const candidates = [...(root.querySelectorAll(sel) || []), ...(document.querySelectorAll(sel) || [])];
          const el = candidates.find(e => elementIsVisible(e) && e.innerText.trim().length > 80);
          if (el) { descEl = el; break; }
        }
      }
  
      if (!descEl) {
        descEl = Array.from(root.querySelectorAll('div, section, article'))
          .filter(el => {
            if (!elementIsVisible(el)) return false;
            const text = el.innerText || '';
            return text.length > 300 && !el.closest('nav, header, footer, aside');
          })
          .sort((a, b) => (b.innerText || '').length - (a.innerText || '').length)[0] || null;
      }
  
      const BAD_HEADINGS = /^(search for jobs|about the job|about the company|browse all)$/i;
  
      const title = (() => {
        const scopeH1 = root.querySelectorAll('h1.text-xl, h1.inline.text-xl, h1[class*="text-xl"]');
        for (const h1 of scopeH1) {
          if (!elementIsVisible(h1)) continue;
          const text = h1.innerText.trim();
          if (text.length > 1 && !BAD_HEADINGS.test(text)) return cleanText(text);
        }
        const anyH1 = root.querySelectorAll('h1');
        for (const h1 of anyH1) {
          if (!elementIsVisible(h1)) continue;
          const text = h1.innerText.trim();
          if (text.length > 1 && !BAD_HEADINGS.test(text) && !/^(search|jobs|find|explore)/i.test(text)) {
            return cleanText(text);
          }
        }
        return '';
      })();
  
      const company = (() => {
        const links = Array.from(root.querySelectorAll('a[href*="/company/"]')).filter(elementIsVisible);
        for (const a of links) {
          const span = a.querySelector('span.font-semibold, span[class*="font-semibold"]');
          const text = (span?.innerText || a.innerText || '').trim().split('\n')[0];
          if (
            text.length > 0
            && text.length < 80
            && !/venture|capital|investor|fund\b|^b2b$/i.test(text)
          ) {
            return cleanText(text);
          }
        }
        const short = links.find(l => {
          const t = l.innerText.trim();
          return t.length > 0 && t.length < 60 && t.split('\n').length === 1;
        });
        return short ? cleanText(short.innerText.trim()) : '';
      })();
  
      const metaParts = (() => {
        const uls = root.querySelectorAll('ul.flex.flex-wrap.text-md, ul[class*="flex-wrap"][class*="text-md"]');
        for (const ul of uls) {
          if (!elementIsVisible(ul)) continue;
          const items = Array.from(ul.querySelectorAll(':scope > li'));
          if (items.length === 0) continue;
          const texts = items.map(li => cleanText(li.innerText)).filter(Boolean);
          const salaryPart = texts.find(t => /[$₹€£]|\d+\s*[kK–-]|L\s*–|equity/i.test(t)) || '';
          const locPart = texts.find(t => /remote|onsite|hybrid|everywhere|\(.*\)/i.test(t) && t !== salaryPart) || '';
          if (salaryPart || locPart) return { salary: salaryPart, location: locPart };
        }
        return { salary: '', location: '' };
      })();
  
      let location = metaParts.location;
      let salary = metaParts.salary;
  
      if (!location) {
        const locEl =
          [...root.querySelectorAll('[data-testid="location-display"]')].find(elementIsVisible) ||
          [...root.querySelectorAll('[class*="location"]')].find(elementIsVisible);
        if (locEl && locEl.innerText.trim()) location = cleanText(locEl.innerText);
      }
  
      if (!salary) {
        const comp = [...root.querySelectorAll('.styles_compensation__3JnvU, [class*="compensation__"]')].find(elementIsVisible);
        if (comp && comp.innerText.trim()) salary = cleanText(comp.innerText);
      }
  
      if (!salary) {
        const cashEl = Array.from(root.querySelectorAll('[class*="compensation"], [class*="salary"]'))
          .filter(elementIsVisible)
          .find(el => /[$₹€£]/.test(el.innerText));
        if (cashEl) salary = cleanText(cashEl.innerText.trim());
      }
  
      const description = descEl ? cleanText(descEl.innerText) : '';
  
      return {
        site: 'wellfound',
        title,
        company,
        location,
        salary,
        description,
        url: window.location.href,
        extractedAt: new Date().toISOString()
      };
    }
  
    // ─── Glassdoor ──────────────────────────────────────────────
    function extractGlassdoor() {
      const title = getFirstMatch([
        '[data-test="job-title"]',
        '.JobDetailTitle',
        '.css-1vg6q84.e1tk4kwz1',
        'h1'
      ]);
  
      const company = getFirstMatch([
        '[data-test="employer-name"]',
        '.css-87uc0g.e1tk4kwz3',
        '.employerName'
      ]);
  
      const location = getFirstMatch([
        '[data-test="location"]',
        '.css-56kyx5.e1tk4kwz5',
        '.location'
      ]);
  
      const description = getTextFromSelectors([
        '.jobDescriptionContent',
        '#JobDescriptionContainer',
        '.desc',
        '[data-test="job-description"]',
        '.JobDetails'
      ]);
  
      return {
        site: 'glassdoor',
        title,
        company,
        location,
        description,
        url: window.location.href,
        extractedAt: new Date().toISOString()
      };
    }
  
    // ─── Generic fallback ──────────────────────────────────────
    function extractGeneric() {
      const SELECTORS = [
        '[class*="job-description"]',
        '[id*="job-description"]',
        '[class*="job-detail"]',
        '[id*="job-detail"]',
        '[class*="description"]',
        'article',
        'main'
      ];
  
      const el = SELECTORS
        .flatMap(s => [...document.querySelectorAll(s)])
        .filter(e => e && elementIsVisible(e) && e.innerText.length > 200)
        .sort((a, b) => b.innerText.length - a.innerText.length)[0];
  
      return {
        site: 'generic',
        title: cleanText(
          [...document.querySelectorAll('h1')].find(elementIsVisible)?.innerText || document.title
        ),
        company: '',
        description: cleanText(el?.innerText || ''),
        url: window.location.href,
        extractedAt: new Date().toISOString()
      };
    }
  
    // ─── Site detection & dispatch ─────────────────────────────
    function detectAndExtract() {
      const hostname = window.location.hostname;
      const url = window.location.href;
  
      if (hostname.includes('linkedin.com')) return extractLinkedIn();
      if (hostname.includes('indeed.com')) return extractIndeed();
      if (hostname.includes('naukri.com')) return extractNaukri();
      if (hostname.includes('wellfound.com')) return extractWellfound();
      if (hostname.includes('glassdoor.com') || hostname.includes('glassdoor.co.in')) return extractGlassdoor();
  
      return extractGeneric();
    }
  
    function extractQualityScore(data) {
      const desc = (data.description || '').trim().length;
      const title = (data.title || '').trim().length;
      const company = (data.company || '').trim().length;
      return desc * 3 + title * 2 + company;
    }
  
    /** Stop polling when we already have a usable JD (faster UX on fully loaded pages). */
    function isGoodEnoughExtract(data) {
      const desc = (data.description || '').trim().length;
      const title = (data.title || '').trim().length;
      const company = (data.company || '').trim().length;
      const score = extractQualityScore(data);
      if (desc >= 400) return true;
      if (desc >= 150 && title >= 10 && company.length >= 2) return true;
      if (score >= 2200) return true;
      return false;
    }
  
    function wait(ms) {
      return new Promise(resolve => setTimeout(resolve, ms));
    }
  
    /** Short polls — only long enough for typical SPAs; bail early when quality plateaus. */
    async function extractWithRetries() {
      const href = window.location.href;
      const host = window.location.hostname;
      const linkedInSlowPath =
        host.includes('linkedin.com') &&
        (href.includes('currentJobId=') ||
          href.includes('/jobs/collections/') ||
          href.includes('/feed/jobs'));
  
      const maxRounds = linkedInSlowPath ? 20 : 10;
      const delayMs = linkedInSlowPath ? 140 : 90;
  
      let best = detectAndExtract();
      let bestScore = extractQualityScore(best);
      let stagnant = 0;
  
      for (let i = 0; i < maxRounds; i++) {
        if (isGoodEnoughExtract(best)) break;
  
        await wait(delayMs);
        const next = detectAndExtract();
        const s = extractQualityScore(next);
        if (s > bestScore) {
          best = next;
          bestScore = s;
          stagnant = 0;
        } else {
          stagnant += 1;
          if (stagnant >= 4 && bestScore >= 500) break;
          if (stagnant >= 6) break;
        }
      }
      return best;
    }
  
    function getSiteInfo() {
      const hostname = window.location.hostname;
      const sites = {
        'linkedin.com': { name: 'LinkedIn', supported: true },
        'indeed.com': { name: 'Indeed', supported: true },
        'naukri.com': { name: 'Naukri', supported: true },
        'wellfound.com': { name: 'Wellfound', supported: true },
        'glassdoor.com': { name: 'Glassdoor', supported: true },
        'glassdoor.co.in': { name: 'Glassdoor', supported: true }
      };
  
      for (const [domain, info] of Object.entries(sites)) {
        if (hostname.includes(domain)) return info;
      }
  
      return { name: hostname, supported: false };
    }
  
    let _lastUrl = window.location.href;
  
    function installSpaHooks() {
      function onUrlChange() {
        const current = window.location.href;
        if (current !== _lastUrl) {
          _lastUrl = current;
          chrome.runtime.sendMessage({ type: 'URL_CHANGED', url: current }).catch(() => {});
        }
      }
  
      const _origPush = history.pushState.bind(history);
      const _origReplace = history.replaceState.bind(history);
  
      history.pushState = function (...args) {
        _origPush(...args);
        onUrlChange();
      };
  
      history.replaceState = function (...args) {
        _origReplace(...args);
        onUrlChange();
      };
  
      window.addEventListener('popstate', onUrlChange);
      window.addEventListener('hashchange', onUrlChange);
    }
  
    installSpaHooks();
  
    // ─── Message listener ──────────────────────────────────────
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.type === 'JD_HISTORY_UPDATED') {
        _lastUrl = message.url || window.location.href;
        chrome.runtime.sendMessage({ type: 'URL_CHANGED', url: _lastUrl }).catch(() => {});
        return false;
      }
  
      if (message.type === 'EXTRACT_JD') {
        void (async () => {
          try {
            const data = await extractWithRetries();
            sendResponse({ success: true, data });
          } catch (error) {
            sendResponse({ success: false, error: error.message });
          }
        })();
        return true;
      }
  
      if (message.type === 'GET_SITE_INFO') {
        sendResponse(getSiteInfo());
      }
  
      return false;
    });
  
    console.log('[JD Extractor Pro] Content script loaded');
  })();
  