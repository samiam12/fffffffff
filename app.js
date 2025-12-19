/**
 * Main Application
 * Coordinates M3U parsing, EPG parsing, stream validation, and video playback
 */

class M3UPlayerApp {
    constructor() {
        this.m3uParser = new M3UParser();
        this.epgParser = new EPGParser();
        this.streamValidator = new StreamValidator();
        this.mpegtsPlayer = null;
        this.currentChannel = null;
        this.channels = [];
        this.epgData = null;
        this.filteredChannels = [];

        // Persistent state
        this.storageKey = 'm3uPlayer.state.v1';
        this.favorites = new Set();
        this.recents = []; // array of { id, ts }
        this.channelOverrides = {}; // channelId -> { name?, group?, logo?, profile? }
        this.channelHealth = {}; // channelId -> 'ok' | 'warn' | 'bad' | undefined
        this.settings = {
            profile: 'default',
            accent: '#2196F3',
            audioFollowsSlot: false
        };
        this._saveTimer = null;

        // Multiview state
        this.isMultiviewMode = false;
        this.multiviewPlayers = [null, null, null, null]; // 4 player slots
        this.multiviewChannels = [null, null, null, null]; // 4 channel slots
        this.activeMultiviewSlot = 0; // Currently selected slot for loading a new channel
        this.activeMultiviewAudioSlot = null; // null means "mute all"
        this.swapPendingSlot = null;

        this.initializeElements();
        this.attachEventListeners();
        this.loadPersistedState();
        this.applyThemeFromSettings();
        this.renderRecents();
    }
    initializeElements() {
        // Input elements
        this.m3uInput = document.getElementById('m3uFile');
        this.m3uFileInput = document.getElementById('m3uFileInput');
        this.epgInput = document.getElementById('epgFile');
        this.epgFileInput = document.getElementById('epgFileInput');
        
        // Buttons
        this.loadBtn = document.getElementById('loadPlaylist');
        this.clearBtn = document.getElementById('clearAll');
        this.toggleSidebarBtn = document.getElementById('toggleSidebar');
        this.toggleMultiviewBtn = document.getElementById('toggleMultiview');
        this.fullscreenLayoutBtn = document.getElementById('fullscreenLayout');

        // Player toolbar buttons
        this.pipBtn = document.getElementById('pipBtn');
        this.reloadBtn = document.getElementById('reloadBtn');
        this.copyUrlBtn = document.getElementById('copyUrlBtn');
        this.openUrlBtn = document.getElementById('openUrlBtn');
        this.healthCheckBtn = document.getElementById('healthCheckBtn');
        this.settingsBtn = document.getElementById('settingsBtn');

        // Sidebar quick
        this.favoritesOnlyToggle = document.getElementById('favoritesOnly');
        this.recentsContainer = document.getElementById('recentsContainer');
        this.recentsList = document.getElementById('recentsList');
        this.clearRecentsBtn = document.getElementById('clearRecents');
        this.channelsMeta = document.getElementById('channelsMeta');

        // Now playing
        this.nowPlayingTitle = document.getElementById('nowPlayingTitle');
        this.nowPlayingSub = document.getElementById('nowPlayingSub');

        // Modals
        this.settingsModal = document.getElementById('settingsModal');
        this.profileSelect = document.getElementById('profileSelect');
        this.accentColorInput = document.getElementById('accentColor');
        this.audioFollowsSlotToggle = document.getElementById('audioFollowsSlot');

        this.editChannelModal = document.getElementById('editChannelModal');
        this.editChannelIdInput = document.getElementById('editChannelId');
        this.editChannelNameInput = document.getElementById('editChannelName');
        this.editChannelGroupInput = document.getElementById('editChannelGroup');
        this.editChannelLogoInput = document.getElementById('editChannelLogo');
        this.editChannelProfileSelect = document.getElementById('editChannelProfile');
        this.saveChannelEditsBtn = document.getElementById('saveChannelEdits');
        this.resetChannelEditsBtn = document.getElementById('resetChannelEdits');

        // EPG toggle removed - EPG is now always in sidebar
        
        // Filters
        this.categoryFilter = document.getElementById('categoryFilter');
        this.searchInput = document.getElementById('searchChannels');
        
        // Display elements
        this.channelsList = document.getElementById('channelsList');
        this.videoPlayer = document.getElementById('videoPlayer');
        this.playerOverlay = document.getElementById('playerOverlay');
        this.playerWrapper = document.getElementById('playerWrapper');
        this.currentChannelName = document.getElementById('currentChannelName');
        this.currentChannelInfo = document.getElementById('currentChannelInfo');
        this.epgContent = document.getElementById('epgSidebarContent');
        this.loading = document.getElementById('loading');
        this.cancelLoadingBtn = document.getElementById('cancelLoading');
        this.toast = document.getElementById('toast');
        this.sidebar = document.getElementById('sidebar');
        this.isLoadingCancelled = false;
        this.currentLoadPromise = null;
        
        // Multiview elements
        this.multiViewGrid = document.getElementById('multiViewGrid');
        this.multiviewSlots = [];
        this.multiviewVideos = [];
        this.multiviewOverlays = [];
        this.multiviewLabels = [];
        this.multiviewAudioButtons = [];
        for (let i = 0; i < 4; i++) {
            this.multiviewSlots.push(document.querySelector(`[data-slot-index="${i}"]`));
            this.multiviewVideos.push(document.getElementById(`mvVideo${i}`));
            this.multiviewOverlays.push(document.getElementById(`mvOverlay${i}`));
            this.multiviewLabels.push(document.getElementById(`mvLabel${i}`));
            this.multiviewAudioButtons.push(document.getElementById(`mvAudioBtn${i}`));
        }
    }

    attachEventListeners() {
        // Load playlist button
        this.loadBtn.addEventListener('click', () => this.loadPlaylist());
        
        // Clear button
        this.clearBtn.addEventListener('click', () => this.clearAll());
        
        // File inputs
        this.m3uFileInput.addEventListener('change', (e) => this.handleFileInput(e, 'm3u'));
        this.epgFileInput.addEventListener('change', (e) => this.handleFileInput(e, 'epg'));
        
        // Toggle sidebar
        this.toggleSidebarBtn.addEventListener('click', () => this.toggleSidebar());
        
        // Multiview and layout buttons
        this.toggleMultiviewBtn.addEventListener('click', () => this.toggleMultiview());
        this.fullscreenLayoutBtn.addEventListener('click', () => this.toggleFullscreenLayout());
        
        // Multiview slots
        this.multiviewSlots.forEach((slot, index) => {
            slot.addEventListener('click', () => {
                this.selectMultiviewSlot(index);
                if (this.settings.audioFollowsSlot) {
                    this.setMultiviewAudioSlotExplicit(index);
                }
            });
        });

        // Multiview audio buttons (stop propagation so it doesn't also select/load accidentally)
        this.multiviewAudioButtons.forEach((btn, index) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.setMultiviewAudioSlot(index);
            });
        });

        // Multiview slot actions (event delegation)
        this.multiViewGrid.addEventListener('click', (e) => this.onMultiviewActionClick(e));

        // Sidebar quick
        this.favoritesOnlyToggle.addEventListener('change', () => this.applyFilters());
        this.clearRecentsBtn.addEventListener('click', () => this.clearRecents());

        // Toolbar actions
        this.pipBtn.addEventListener('click', () => this.togglePiP());
        this.reloadBtn.addEventListener('click', () => this.reloadActive());
        this.copyUrlBtn.addEventListener('click', () => this.copyActiveUrl());
        this.openUrlBtn.addEventListener('click', () => this.openActiveUrl());
        this.healthCheckBtn.addEventListener('click', () => this.checkVisibleHealth());
        this.settingsBtn.addEventListener('click', () => this.openModal('settingsModal'));

        // Modal close handlers
        document.querySelectorAll('[data-close-modal]').forEach(el => {
            el.addEventListener('click', () => this.closeModal(el.getAttribute('data-close-modal')));
        });

        // Settings inputs
        this.profileSelect.addEventListener('change', () => {
            this.settings.profile = this.profileSelect.value;
            this.savePersistedState();
            this.showToast('Playback profile updated (applies on next load/reload)', 'success');
        });
        this.accentColorInput.addEventListener('input', () => {
            this.settings.accent = this.accentColorInput.value;
            this.applyThemeFromSettings();
            this.savePersistedState();
        });
        this.audioFollowsSlotToggle.addEventListener('change', () => {
            this.settings.audioFollowsSlot = !!this.audioFollowsSlotToggle.checked;
            this.savePersistedState();
        });

        // Edit channel modal actions
        this.saveChannelEditsBtn.addEventListener('click', () => this.saveChannelEdits());
        this.resetChannelEditsBtn.addEventListener('click', () => this.resetChannelEdits());

        // EPG toggle removed
        
        // Category filter
        this.categoryFilter.addEventListener('change', () => this.applyFilters());
        
        // Search input
        this.searchInput.addEventListener('input', () => this.applyFilters());
        
        // Video player events
        this.videoPlayer.addEventListener('loadstart', () => this.onVideoLoadStart());
        this.videoPlayer.addEventListener('error', (e) => this.onVideoError(e));
        this.videoPlayer.addEventListener('play', () => this.hideOverlay());
        this.videoPlayer.addEventListener('playing', () => this.hideOverlay());
        this.videoPlayer.addEventListener('waiting', () => this.onVideoWaiting());
        this.videoPlayer.addEventListener('canplay', () => this.onVideoCanPlay());
        
        // Cancel loading button
        this.cancelLoadingBtn.addEventListener('click', () => this.cancelLoading());
        
        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => this.handleKeyboard(e));

        // Fullscreen change: auto-hide sidebars when fullscreen is active
        document.addEventListener('fullscreenchange', () => this.onFullscreenChange());
    }

    handleKeyboard(event) {
        // Don't handle shortcuts when typing in inputs
        if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') {
            return;
        }

        switch(event.key) {
            case 'ArrowUp':
                event.preventDefault();
                this.navigateChannels(-1);
                break;
            case 'ArrowDown':
                event.preventDefault();
                this.navigateChannels(1);
                break;
            case ' ':
                event.preventDefault();
                this.togglePlayPause();
                break;
            case 'f':
            case 'F':
                event.preventDefault();
                this.toggleFullscreen();
                break;
            case 'm':
            case 'M':
                event.preventDefault();
                this.toggleMultiview();
                break;
            case 'l':
            case 'L':
                event.preventDefault();
                this.toggleFullscreenLayout();
                break;
            case 'r':
            case 'R':
                event.preventDefault();
                this.reloadActive();
                break;
            case 'p':
            case 'P':
                event.preventDefault();
                this.togglePiP();
                break;
            case 'Escape':
                if (this.isMultiviewMode) {
                    this.toggleMultiview();
                }
                if (document.body.classList.contains('is-fullscreen-layout')) {
                    this.toggleFullscreenLayout();
                }
                break;
        }
    }

    navigateChannels(direction) {
        if (this.filteredChannels.length === 0) return;
        
        const currentIndex = this.currentChannel 
            ? this.filteredChannels.findIndex(c => c.id === this.currentChannel.id)
            : -1;
        
        let newIndex = currentIndex + direction;
        if (newIndex < 0) newIndex = this.filteredChannels.length - 1;
        if (newIndex >= this.filteredChannels.length) newIndex = 0;
        
        this.playChannel(this.filteredChannels[newIndex]);
        
        // Scroll to channel in list
        const channelElement = document.querySelector(`[data-channel-id="${this.filteredChannels[newIndex].id}"]`);
        if (channelElement) {
            channelElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }

    getActiveVideoElement() {
        if (this.isMultiviewMode) {
            return this.multiviewVideos[this.activeMultiviewSlot];
        }
        return this.videoPlayer;
    }

    togglePlayPause() {
        const video = this.getActiveVideoElement();
        if (!video) return;

        if (video.paused) {
            video.play();
        } else {
            video.pause();
        }
    }

    toggleFullscreen() {
        const target = this.isMultiviewMode ? this.multiViewGrid : this.playerWrapper;
        if (!target) return;

        if (!document.fullscreenElement) {
            // Prefer layout fullscreen for nicer UI; fall back to video fullscreen when needed.
            target.requestFullscreen().catch(err => {
                console.warn('Layout fullscreen failed, trying video fullscreen:', err);
                const video = this.getActiveVideoElement();
                if (video && video.requestFullscreen) {
                    video.requestFullscreen().catch(err2 => {
                        console.warn('Fullscreen failed:', err2);
                    });
                }
            });
        } else {
            document.exitFullscreen();
        }
    }

    onFullscreenChange() {
        // When actually fullscreen, hide sidebars for a cleaner fullscreen UI.
        const isFs = !!document.fullscreenElement;
        document.body.classList.toggle('is-actual-fullscreen', isFs);
    }

    onVideoWaiting() {
        // Show buffering indicator
        if (!this.videoPlayer.paused) {
            this.showOverlay();
            this.currentChannelInfo.textContent = 'Buffering...';
        }
    }

    onVideoCanPlay() {
        // Hide overlay when video can play
        if (!this.videoPlayer.paused) {
            this.hideOverlay();
        }
    }

    async loadPlaylist() {
        const m3uSource = this.m3uInput.value.trim();
        const epgSource = this.epgInput.value.trim();
        
        if (!m3uSource) {
            this.showToast('Please provide an M3U playlist URL or file', 'error');
            return;
        }

        try {
            this.showLoading(true);
            
            // Load M3U playlist
            this.channels = await this.m3uParser.parse(m3uSource);
            
            if (this.channels.length === 0) {
                throw new Error('No channels found in playlist');
            }
            
            this.showToast(`Loaded ${this.channels.length} channels`, 'success');
            
            // Load EPG if provided
            if (epgSource) {
                try {
                    console.log('Loading EPG from:', epgSource);
                    this.epgData = await this.epgParser.parse(epgSource);
                    const aligned = this.epgParser.alignWithChannels(this.channels);
                    this.epgData.aligned = aligned;
                    const alignedCount = aligned.size;
                    console.log(`EPG loaded: ${alignedCount} channels aligned`);
                    this.showToast(`EPG loaded (${alignedCount} channels)`, 'success');
                } catch (error) {
                    console.error('EPG loading failed:', error);
                    const errorMsg = error.message || 'Unknown error';
                    // Show more detailed error on mobile devices
                    if (errorMsg.includes('timeout') || errorMsg.includes('Failed to fetch')) {
                        this.showToast('EPG timeout - check network connection', 'warning');
                    } else {
                        this.showToast(`EPG failed: ${errorMsg.substring(0, 50)}`, 'warning');
                    }
                }
            }
            
            // Update UI
            this.updateCategoryFilter();
            this.applyFilters();
            this.renderRecents();
            
        } catch (error) {
            console.error('Error loading playlist:', error);
            this.showToast(`Error: ${error.message}`, 'error');
        } finally {
            this.showLoading(false);
        }
    }

    handleFileInput(event, type) {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            const content = e.target.result;
            if (type === 'm3u') {
                this.m3uInput.value = file.name;
                // Store content for later use
                this.m3uFileContent = content;
                // Parse directly from content
                setTimeout(() => {
                    this.m3uParser.parse(content).then(channels => {
                        this.channels = channels;
                        this.updateCategoryFilter();
                        this.applyFilters();
                        this.showToast(`Loaded ${channels.length} channels from file`, 'success');
                    }).catch(err => {
                        this.showToast(`Error parsing file: ${err.message}`, 'error');
                    });
                }, 100);
            } else if (type === 'epg') {
                this.epgInput.value = file.name;
                this.epgFileContent = content;
                setTimeout(() => {
                    this.epgParser.parse(content).then(data => {
                        this.epgData = data;
                        const aligned = this.epgParser.alignWithChannels(this.channels);
                        this.epgData.aligned = aligned;
                        this.showToast('EPG loaded from file', 'success');
                        if (this.currentChannel) {
                            this.updateEPGDisplay(this.currentChannel);
                        }
                    }).catch(err => {
                        this.showToast(`Error parsing EPG: ${err.message}`, 'error');
                    });
                }, 100);
            }
        };
        reader.readAsText(file);
    }

    updateCategoryFilter() {
        const categories = new Set(this.m3uParser.getCategories());

        // Include custom override groups
        Object.values(this.channelOverrides || {}).forEach(ov => {
            if (ov && ov.group && ov.group.trim()) {
                categories.add(ov.group.trim());
            }
        });

        const sorted = Array.from(categories).sort();

        this.categoryFilter.innerHTML = '<option value="">All Categories</option>';
        sorted.forEach(category => {
            const option = document.createElement('option');
            option.value = category;
            option.textContent = category;
            this.categoryFilter.appendChild(option);
        });
    }

    applyFilters() {
        let filtered = [...this.channels]; // Create a copy

        // Favorites only
        if (this.favoritesOnlyToggle && this.favoritesOnlyToggle.checked) {
            filtered = filtered.filter(ch => this.favorites.has(ch.id));
        }
        
        // Apply category filter
        const category = this.categoryFilter.value;
        if (category) {
            filtered = filtered.filter(channel => {
                const display = this.getChannelDisplay(channel);
                return (display.category || channel.groupTitle) === category;
            });
        }
        
        // Apply search filter
        const searchQuery = this.searchInput.value.trim();
        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            filtered = filtered.filter(channel => {
                const display = this.getChannelDisplay(channel);
                return (
                    display.name.toLowerCase().includes(lowerQuery) ||
                    (channel.tvgName && channel.tvgName.toLowerCase().includes(lowerQuery)) ||
                    (display.category && display.category.toLowerCase().includes(lowerQuery))
                );
            });
        }
        
        this.filteredChannels = filtered;
        this.renderChannels();
    }

    // ============ Persistence + UI helpers ============

    loadPersistedState() {
        try {
            const raw = localStorage.getItem(this.storageKey);
            if (!raw) {
                // defaults
                this.profileSelect.value = this.settings.profile;
                this.accentColorInput.value = this.settings.accent;
                this.audioFollowsSlotToggle.checked = !!this.settings.audioFollowsSlot;
                return;
            }

            const parsed = JSON.parse(raw);

            if (Array.isArray(parsed.favorites)) {
                this.favorites = new Set(parsed.favorites);
            }
            if (Array.isArray(parsed.recents)) {
                this.recents = parsed.recents.filter(r => r && r.id).slice(0, 20);
            }
            if (parsed.channelOverrides && typeof parsed.channelOverrides === 'object') {
                this.channelOverrides = parsed.channelOverrides;
            }
            if (parsed.settings && typeof parsed.settings === 'object') {
                this.settings = {
                    ...this.settings,
                    ...parsed.settings
                };
            }
        } catch (e) {
            console.warn('Failed to load persisted state:', e);
        }

        // hydrate inputs
        if (this.profileSelect) this.profileSelect.value = this.settings.profile || 'default';
        if (this.accentColorInput) this.accentColorInput.value = this.settings.accent || '#2196F3';
        if (this.audioFollowsSlotToggle) this.audioFollowsSlotToggle.checked = !!this.settings.audioFollowsSlot;
    }

    savePersistedState() {
        // debounce
        if (this._saveTimer) clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => {
            try {
                const payload = {
                    favorites: Array.from(this.favorites),
                    recents: this.recents.slice(0, 20),
                    channelOverrides: this.channelOverrides,
                    settings: this.settings
                };
                localStorage.setItem(this.storageKey, JSON.stringify(payload));
            } catch (e) {
                console.warn('Failed to save state:', e);
            }
        }, 250);
    }

    applyThemeFromSettings() {
        const accent = this.settings.accent || '#2196F3';
        document.documentElement.style.setProperty('--primary-color', accent);
        document.documentElement.style.setProperty('--accent', accent);
    }

    getEffectiveProfileName(channel) {
        const ov = channel ? (this.channelOverrides[channel.id] || {}) : {};
        const candidate = (ov.profile || this.settings.profile || 'default').trim();
        if (candidate === 'lowlatency' || candidate === 'stable' || candidate === 'default') {
            return candidate;
        }
        return 'default';
    }

    getMpegtsPlayerConfig(url, profileName) {
        // IMPORTANT: default profile must remain exactly the same as the original config.
        const baseDefault = {
            type: 'mpegts',
            isLive: true,
            url: url,
            // Optimize for low buffering
            enableWorker: true,
            enableStashBuffer: false, // Disable stash buffer to reduce latency
            stashInitialSize: 128, // Smaller initial buffer
            autoCleanupSourceBuffer: true,
            accurateSeek: false,
            seekType: 'range', // Use range requests for better performance
            seekParamStart: 'bstart',
            seekParamEnd: 'bend',
            rangeLoadZeroStart: false,
            liveSyncLatencyChasing: true, // Chase latency for live streams
            liveSyncLatency: 1.5, // Lower latency target
            liveMaxLatencyDuration: 3, // Max latency before skipping
            liveDurationInfinity: true,
            liveBackBufferLength: 0 // No back buffer for live streams
        };

        if (profileName === 'lowlatency') {
            return {
                ...baseDefault,
                enableStashBuffer: false,
                stashInitialSize: 64,
                liveSyncLatency: 1.0,
                liveMaxLatencyDuration: 2
            };
        }

        if (profileName === 'stable') {
            return {
                ...baseDefault,
                enableStashBuffer: true,
                stashInitialSize: 512,
                liveSyncLatency: 3.0,
                liveMaxLatencyDuration: 7
            };
        }

        return baseDefault;
    }

    getChannelById(channelId) {
        return this.channels.find(c => c.id === channelId) || null;
    }

    getChannelDisplay(channel) {
        const override = this.channelOverrides[channel.id] || {};
        const name = (override.name || '').trim() || channel.name;
        const category = (override.group || '').trim() || channel.category || channel.groupTitle || 'Uncategorized';
        const logoUrl = (override.logo || '').trim() || channel.tvgLogo || channel.logo || 'https://via.placeholder.com/60x40?text=No+Logo';
        return { name, category, logoUrl, override };
    }

    toggleFavorite(channelId) {
        if (this.favorites.has(channelId)) {
            this.favorites.delete(channelId);
        } else {
            this.favorites.add(channelId);
        }
        this.savePersistedState();
        this.applyFilters();
    }

    addRecent(channelId) {
        const now = Date.now();
        this.recents = [{ id: channelId, ts: now }, ...this.recents.filter(r => r.id !== channelId)].slice(0, 20);
        this.savePersistedState();
        this.renderRecents();
    }

    clearRecents() {
        this.recents = [];
        this.savePersistedState();
        this.renderRecents();
    }

    renderRecents() {
        if (!this.recentsContainer || !this.recentsList) return;

        if (!this.recents.length) {
            this.recentsContainer.style.display = 'none';
            this.recentsList.innerHTML = '';
            return;
        }

        this.recentsContainer.style.display = 'block';
        this.recentsList.innerHTML = '';

        for (const r of this.recents) {
            const ch = this.getChannelById(r.id);
            if (!ch) continue;
            const display = this.getChannelDisplay(ch);

            const el = document.createElement('div');
            el.className = 'recent-item';
            el.textContent = display.name;
            el.addEventListener('click', () => this.playChannel(ch));
            this.recentsList.appendChild(el);
        }
    }

    getProgramsForChannel(channel) {
        if (!this.epgData || !this.epgData.aligned) return [];
        return this.epgData.aligned.get(channel.id) || [];
    }

    getNowNextPlain(channel) {
        const programs = this.getProgramsForChannel(channel);
        if (!programs || !programs.length) return '';

        const now = Date.now();
        const current = programs.find(p => p.start <= now && p.stop >= now);
        const next = programs.find(p => p.start > now);
        const curTitle = current?.title ? current.title : '';
        const nextTitle = next?.title ? next.title : '';

        if (curTitle && nextTitle) return `Now: ${curTitle} • Next: ${nextTitle}`;
        if (curTitle) return `Now: ${curTitle}`;
        if (nextTitle) return `Next: ${nextTitle}`;
        return '';
    }

    getNowNextText(channel) {
        const programs = this.getProgramsForChannel(channel);
        if (!programs || !programs.length) return '';

        const now = Date.now();
        const current = programs.find(p => p.start <= now && p.stop >= now);
        const next = programs.find(p => p.start > now);

        const curTitle = current?.title ? this.escapeHtml(current.title) : '';
        const nextTitle = next?.title ? this.escapeHtml(next.title) : '';

        if (curTitle && nextTitle) return `<strong>Now:</strong> ${curTitle} • <strong>Next:</strong> ${nextTitle}`;
        if (curTitle) return `<strong>Now:</strong> ${curTitle}`;
        if (nextTitle) return `<strong>Next:</strong> ${nextTitle}`;
        return '';
    }

    openModal(modalId) {
        const modal = document.getElementById(modalId);
        if (!modal) return;

        // hydrate settings modal values
        if (modalId === 'settingsModal') {
            this.profileSelect.value = this.settings.profile || 'default';
            this.accentColorInput.value = this.settings.accent || '#2196F3';
            this.audioFollowsSlotToggle.checked = !!this.settings.audioFollowsSlot;
        }

        modal.classList.add('open');
        modal.setAttribute('aria-hidden', 'false');
    }

    closeModal(modalId) {
        const modal = document.getElementById(modalId);
        if (!modal) return;
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
    }

    openEditChannelModal(channelId) {
        const channel = this.getChannelById(channelId);
        if (!channel) return;

        const override = this.channelOverrides[channelId] || {};

        this.editChannelIdInput.value = channelId;
        this.editChannelNameInput.value = override.name || '';
        this.editChannelGroupInput.value = override.group || '';
        this.editChannelLogoInput.value = override.logo || '';
        this.editChannelProfileSelect.value = override.profile || '';

        this.openModal('editChannelModal');
    }

    saveChannelEdits() {
        const channelId = this.editChannelIdInput.value;
        if (!channelId) return;

        const name = (this.editChannelNameInput.value || '').trim();
        const group = (this.editChannelGroupInput.value || '').trim();
        const logo = (this.editChannelLogoInput.value || '').trim();
        const profile = (this.editChannelProfileSelect.value || '').trim();

        if (!name && !group && !logo && !profile) {
            delete this.channelOverrides[channelId];
        } else {
            this.channelOverrides[channelId] = { name, group, logo, profile };
        }

        this.savePersistedState();
        this.updateCategoryFilter();
        this.applyFilters();
        if (this.currentChannel && this.currentChannel.id === channelId) {
            this.setCurrentChannel(this.currentChannel);
        }
        this.closeModal('editChannelModal');
        this.showToast('Channel updated', 'success');
    }

    resetChannelEdits() {
        const channelId = this.editChannelIdInput.value;
        if (!channelId) return;

        delete this.channelOverrides[channelId];
        this.savePersistedState();
        this.updateCategoryFilter();
        this.applyFilters();
        this.closeModal('editChannelModal');
        this.showToast('Channel reset', 'success');
    }

    getActiveChannel() {
        if (this.isMultiviewMode) {
            return this.multiviewChannels[this.activeMultiviewSlot] || null;
        }
        return this.currentChannel;
    }

    async reloadActive() {
        if (this.isMultiviewMode) {
            return this.reloadMultiviewSlot(this.activeMultiviewSlot);
        }
        return this.reloadSingle();
    }

    async reloadSingle() {
        const channel = this.currentChannel;
        if (!channel) {
            this.showToast('No channel selected', 'warning');
            return;
        }

        try {
            this.isLoadingCancelled = false;
            this.showOverlay();
            this.showLoading(true);

            this.stopPlayback();
            await new Promise(resolve => setTimeout(resolve, 100));

            await this.loadStream(channel.url, channel);
            this.showLoading(false);
            this.hideOverlay();
            this.showToast('Stream reloaded', 'success');
        } catch (e) {
            console.error('Reload failed:', e);
            this.showLoading(false);
            this.showOverlay();
            this.showToast(`Reload failed: ${e.message}`, 'error');
        }
    }

    async copyActiveUrl() {
        const channel = this.getActiveChannel();
        if (!channel) return this.showToast('No stream selected', 'warning');

        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(channel.url);
                this.showToast('Copied URL', 'success');
            } else {
                prompt('Copy stream URL:', channel.url);
            }
        } catch (e) {
            prompt('Copy stream URL:', channel.url);
        }
    }

    openActiveUrl() {
        const channel = this.getActiveChannel();
        if (!channel) return this.showToast('No stream selected', 'warning');
        window.open(channel.url, '_blank', 'noopener,noreferrer');
    }

    async togglePiP() {
        const video = this.getActiveVideoElement();
        if (!video) return;

        try {
            if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
                return;
            }
            if (video.requestPictureInPicture) {
                await video.requestPictureInPicture();
            } else {
                this.showToast('PiP not supported in this browser', 'warning');
            }
        } catch (e) {
            console.warn('PiP error:', e);
            this.showToast('PiP failed', 'warning');
        }
    }

    async checkVisibleHealth() {
        if (!this.filteredChannels || this.filteredChannels.length === 0) {
            this.showToast('No channels to check', 'warning');
            return;
        }

        const targets = this.filteredChannels.slice(0, 30);
        this.showToast(`Checking ${targets.length} streams...`, 'info');

        try {
            const results = await this.streamValidator.validateBatch(targets.map(c => c.url), 5);
            const urlToChannelId = new Map(targets.map(c => [c.url, c.id]));

            for (const res of results) {
                const id = urlToChannelId.get(res.url);
                if (!id) continue;

                if (res.valid) {
                    this.channelHealth[id] = 'ok';
                } else {
                    this.channelHealth[id] = 'bad';
                }
            }

            this.applyFilters();
            this.showToast('Health check complete', 'success');
        } catch (e) {
            console.warn('Health check failed:', e);
            this.showToast('Health check failed', 'warning');
        }
    }

    setMultiviewAudioSlotExplicit(slotIndex) {
        if (!this.isMultiviewMode) return;
        this.activeMultiviewAudioSlot = slotIndex;
        this.applyMultiviewAudioState();
    }

    onMultiviewActionClick(event) {
        const btn = event.target?.closest?.('.mv-action');
        if (!btn) return;

        event.preventDefault();
        event.stopPropagation();

        const action = btn.getAttribute('data-action');
        const slot = parseInt(btn.getAttribute('data-slot'), 10);
        if (Number.isNaN(slot)) return;

        switch (action) {
            case 'clear':
                this.clearMultiviewSlot(slot);
                break;
            case 'reload':
                this.reloadMultiviewSlot(slot);
                break;
            case 'fullscreen':
                this.fullscreenMultiviewSlot(slot);
                break;
            case 'swap':
                this.swapMultiviewSlot(slot);
                break;
        }
    }

    clearMultiviewSlot(slotIndex) {
        if (slotIndex < 0 || slotIndex >= 4) return;

        if (this.multiviewPlayers[slotIndex]) {
            this.multiviewPlayers[slotIndex].destroy();
            this.multiviewPlayers[slotIndex] = null;
        }

        const video = this.multiviewVideos[slotIndex];
        video.pause();
        video.src = '';
        video.load();
        video.muted = true;

        this.multiviewChannels[slotIndex] = null;
        this.multiviewLabels[slotIndex].textContent = `Slot ${slotIndex + 1}`;
        this.multiviewOverlays[slotIndex].textContent = 'Click a channel to load';
        this.multiviewOverlays[slotIndex].classList.remove('hidden');

        if (this.activeMultiviewAudioSlot === slotIndex) {
            this.activeMultiviewAudioSlot = null;
            this.applyMultiviewAudioState();
        }

        this.showToast(`Slot ${slotIndex + 1} cleared`, 'success');
    }

    async reloadMultiviewSlot(slotIndex) {
        const ch = this.multiviewChannels[slotIndex];
        if (!ch) {
            this.showToast('Nothing to reload in this slot', 'warning');
            return;
        }
        await this.loadChannelIntoMultiviewSlot(ch, slotIndex);
        this.showToast(`Slot ${slotIndex + 1} reloaded`, 'success');
    }

    fullscreenMultiviewSlot(slotIndex) {
        const slot = this.multiviewSlots[slotIndex];
        if (!slot || !slot.requestFullscreen) {
            this.showToast('Fullscreen not supported', 'warning');
            return;
        }
        slot.requestFullscreen().catch(err => console.warn('Slot fullscreen failed:', err));
    }

    swapMultiviewSlot(slotIndex) {
        if (!this.isMultiviewMode) return;

        // first click sets pending slot
        if (this.swapPendingSlot === null) {
            this.swapPendingSlot = slotIndex;
            this.multiviewSlots[slotIndex].classList.add('swap-pending');
            this.showToast('Select another slot to swap', 'info');
            return;
        }

        // clicking same slot cancels
        if (this.swapPendingSlot === slotIndex) {
            this.multiviewSlots[slotIndex].classList.remove('swap-pending');
            this.swapPendingSlot = null;
            this.showToast('Swap cancelled', 'info');
            return;
        }

        // swap channels
        const a = this.swapPendingSlot;
        const b = slotIndex;

        this.multiviewSlots[a].classList.remove('swap-pending');
        this.swapPendingSlot = null;

        const chA = this.multiviewChannels[a];
        const chB = this.multiviewChannels[b];

        this.multiviewChannels[a] = chB;
        this.multiviewChannels[b] = chA;

        // swap audio selection
        if (this.activeMultiviewAudioSlot === a) this.activeMultiviewAudioSlot = b;
        else if (this.activeMultiviewAudioSlot === b) this.activeMultiviewAudioSlot = a;

        // reload slots to apply swap
        if (chB) this.loadChannelIntoMultiviewSlot(chB, a); else this.clearMultiviewSlot(a);
        if (chA) this.loadChannelIntoMultiviewSlot(chA, b); else this.clearMultiviewSlot(b);

        this.applyMultiviewAudioState();
        this.showToast('Slots swapped', 'success');
    }

    // ============ End helpers ============

    renderChannels() {
        console.log('Rendering channels:', this.filteredChannels.length);

        if (this.channelsMeta) {
            this.channelsMeta.textContent = `${this.filteredChannels.length} / ${this.channels.length}`;
        }

        if (!this.channelsList) {
            console.error('channelsList element not found!');
            return;
        }

        if (this.filteredChannels.length === 0) {
            this.channelsList.innerHTML = '<p class="empty-state">No channels match your filters</p>';
            return;
        }

        this.channelsList.innerHTML = '';

        this.filteredChannels.forEach(channel => {
            const channelItem = document.createElement('div');
            channelItem.className = 'channel-item';
            channelItem.dataset.channelId = channel.id;
            channelItem.tabIndex = 0;

            if (this.currentChannel && this.currentChannel.id === channel.id) {
                channelItem.classList.add('active');
            }

            const display = this.getChannelDisplay(channel);
            const isFav = this.favorites.has(channel.id);
            const health = this.channelHealth[channel.id];
            const healthClass = health === 'ok' ? 'ok' : health === 'warn' ? 'warn' : health === 'bad' ? 'bad' : '';

            const nowNext = this.getNowNextText(channel);

            channelItem.innerHTML = `
                <div class="channel-item-content">
                    <img class="channel-logo" src="${display.logoUrl}" alt="${this.escapeHtml(display.name)}" onerror="this.src='https://via.placeholder.com/60x40?text=No+Logo'">
                    <div class="channel-details">
                        <div class="channel-name">
                            <span class="channel-health-dot ${healthClass}"></span>${this.escapeHtml(display.name)}
                        </div>
                        <div class="channel-info">${this.escapeHtml(display.category)}</div>
                        ${nowNext ? `<div class="channel-epg">${nowNext}</div>` : ''}
                    </div>
                    <div class="channel-item-actions">
                        <button class="channel-action-btn ${isFav ? 'is-favorite' : ''}" data-action="favorite" title="Favorite">${isFav ? '★' : '☆'}</button>
                        <button class="channel-action-btn" data-action="edit" title="Edit">✎</button>
                    </div>
                </div>
            `;

            channelItem.addEventListener('click', (e) => {
                const action = e.target?.getAttribute?.('data-action');
                if (action === 'favorite') {
                    e.stopPropagation();
                    this.toggleFavorite(channel.id);
                    return;
                }
                if (action === 'edit') {
                    e.stopPropagation();
                    this.openEditChannelModal(channel.id);
                    return;
                }

                this.playChannel(channel);
            });

            channelItem.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.playChannel(channel);
                }
            });

            this.channelsList.appendChild(channelItem);
        });
    }

    async playChannel(channel) {
        // In multiview mode, load channel into the active slot instead of single player
        if (this.isMultiviewMode) {
            return this.loadChannelIntoMultiviewSlot(channel, this.activeMultiviewSlot);
        }

        if (this.currentChannel && this.currentChannel.id === channel.id) {
            return; // Already playing
        }

        this.addRecent(channel.id);

        // Reset cancel flag
        this.isLoadingCancelled = false;

        try {
            // Update UI
            this.setCurrentChannel(channel);
            this.showOverlay();
            this.showLoading(true);
            
            // Stop current playback
            this.stopPlayback();
            
            // Small delay to ensure cleanup
            await new Promise(resolve => setTimeout(resolve, 100));
            
            // Check if cancelled
            if (this.isLoadingCancelled) {
                this.showLoading(false);
                return;
            }
            
            // Validate stream (non-blocking, don't wait too long)
            const validationPromise = this.streamValidator.validate(channel.url).catch(() => null);
            
            // Play stream (don't wait for validation)
            try {
                this.currentLoadPromise = this.loadStream(channel.url, channel);
                await this.currentLoadPromise;
                
                // Check if cancelled after loading
                if (this.isLoadingCancelled) {
                    this.stopPlayback();
                    this.showLoading(false);
                    return;
                }
                
                this.showLoading(false);
            } catch (streamError) {
                // Don't show error if user cancelled
                if (this.isLoadingCancelled) {
                    this.showLoading(false);
                    return;
                }
                
                // Check validation result
                const validation = await validationPromise;
                if (validation && !validation.valid && validation.checked) {
                    this.showToast(`Stream error: ${validation.error || streamError.message}`, 'error');
                } else {
                    this.showToast(`Stream error: ${streamError.message}`, 'error');
                }
                this.showLoading(false);
                this.showOverlay();
            }
            
        } catch (error) {
            // Don't show error if user cancelled
            if (this.isLoadingCancelled) {
                this.showLoading(false);
                return;
            }
            
            console.error('Error playing channel:', error);
            this.showToast(`Error playing channel: ${error.message}`, 'error');
            this.showLoading(false);
            this.showOverlay();
        } finally {
            this.currentLoadPromise = null;
        }
    }
    
    cancelLoading() {
        console.log('Loading cancelled by user');
        this.isLoadingCancelled = true;
        this.stopPlayback();
        this.showLoading(false);
        this.showOverlay();
        this.showToast('Loading cancelled', 'warning');
    }

    async loadStream(url, channel = null) {
        return new Promise((resolve, reject) => {
            let resolved = false;
            let timeoutId = null;
            let errorCount = 0;
            const maxRetries = 3;

            const cleanup = () => {
                if (timeoutId) clearTimeout(timeoutId);
            };

            const resolveOnce = () => {
                if (!resolved) {
                    resolved = true;
                    cleanup();
                    resolve();
                }
            };

            const rejectOnce = (error) => {
                if (!resolved) {
                    resolved = true;
                    cleanup();
                    reject(error);
                }
            };

            // Use mpegts.js for ALL streams - it handles MPEG-TS natively
            if (typeof mpegts !== 'undefined' && mpegts.getFeatureList().mseLivePlayback) {
                console.log('Using mpegts.js for MPEG-TS stream playback...');
                
                // Destroy previous player if exists
                if (this.mpegtsPlayer) {
                    this.mpegtsPlayer.destroy();
                    this.mpegtsPlayer = null;
                }
                
                const profile = this.getEffectiveProfileName(channel);
                const config = this.getMpegtsPlayerConfig(url, profile);

                // Create MPEG-TS player (default profile keeps the original settings unchanged)
                this.mpegtsPlayer = mpegts.createPlayer(config);
                
                // Attach to video element
                this.mpegtsPlayer.attachMediaElement(this.videoPlayer);
                
                // Load and play
                this.mpegtsPlayer.load();
                
                // Handle errors - suppress format errors, only show critical ones
                this.mpegtsPlayer.on(mpegts.Events.ERROR, (errorType, errorDetail, errorInfo) => {
                    // Only log errors, don't show format/media errors to user
                    if (errorType === mpegts.ErrorTypes.NETWORK_ERROR) {
                        console.warn('Network issue (stream may still work):', errorDetail);
                        // Don't reject on network errors - stream might still work
                    } else if (errorType === mpegts.ErrorTypes.MEDIA_ERROR) {
                        console.warn('Media issue (stream may still work):', errorDetail);
                        // Don't reject on media errors - stream might still work
                    } else {
                        console.warn('MPEG-TS warning:', errorDetail);
                    }
                    // Only reject on fatal errors that actually stop playback
                    // Most errors are non-fatal and stream continues
                });
                
                // Play when ready
                setTimeout(() => {
                    this.videoPlayer.play().then(() => {
                        console.log('MPEG-TS playback started successfully!');
                        resolveOnce();
                    }).catch(err => {
                        console.warn('Autoplay failed, but stream is ready:', err);
                        this.videoPlayer.muted = false;
                        this.videoPlayer.play().then(() => {
                            resolveOnce();
                        }).catch(() => {
                            resolveOnce(); // Stream is ready even if autoplay fails
                        });
                    });
                }, 200);
            } else {
                rejectOnce(new Error('MPEG-TS playback not supported - MSE Live Playback required'));
            }
        });
    }

    // OLD FUNCTION - REMOVED - Now using mpegts.js directly
    _old_tryMPEGTSDirect(url, resolveOnce, rejectOnce) {
        // For direct MPEG-TS streams, try multiple approaches:
        // 1. First, try the URL as-is (might be HLS endpoint that serves TS)
        // 2. If that fails, wrap it in an HLS playlist structure
        
        console.log('MPEG-TS stream detected, trying multiple playback methods...');
        
        let attempts = 0;
        const maxAttempts = 2;
        
        const tryAsHLS = () => {
            attempts++;
            console.log(`Attempt ${attempts}: Trying URL as HLS endpoint...`);
            
            if (this.hls) {
                this.hls.destroy();
            }
            
            this.hls = new Hls({
                enableWorker: true,
                debug: true,
                maxFragLoadingTimeOut: 30000,
                fragLoadingTimeOut: 30000,
                manifestLoadingTimeOut: 20000,
                xhrSetup: (xhr, segmentUrl) => {
                    xhr.withCredentials = false;
                    xhr.timeout = 30000;
                    xhr.setRequestHeader('Accept', 'video/mp2t, application/vnd.apple.mpegurl, */*');
                }
            });
            
            this.hls.loadSource(url);
            this.hls.attachMedia(this.videoPlayer);
            
            this.hls.on(Hls.Events.MANIFEST_PARSED, () => {
                console.log('MPEG-TS stream loaded as HLS, starting playback...');
                setTimeout(() => {
                    this.videoPlayer.play().then(() => {
                        console.log('MPEG-TS playback started successfully!');
                        resolveOnce();
                    }).catch(() => {
                        console.log('MPEG-TS stream ready (autoplay blocked)');
                        resolveOnce();
                    });
                }, 200);
            });
            
            this.hls.on(Hls.Events.ERROR, (event, data) => {
                console.error('HLS error for MPEG-TS:', data.type, data.details);
                
                if (data.fatal) {
                    if (attempts < maxAttempts && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                        // Try wrapping in HLS playlist
                        console.log('Trying to wrap MPEG-TS in HLS playlist...');
                        this.hls.destroy();
                        this.tryWrappedMPEGTS(url, resolveOnce, rejectOnce);
                    } else {
                        rejectOnce(new Error(`MPEG-TS stream error: ${data.details || data.type}`));
                    }
                }
            });
        };
        
        // Start with trying as HLS
        tryAsHLS();
    }
    
    tryWrappedMPEGTS(url, resolveOnce, rejectOnce) {
        // Wrap direct MPEG-TS in HLS playlist structure
        // This works for single TS files, not live streams
        console.log('Wrapping MPEG-TS in HLS playlist structure...');
        
        const m3u8Content = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#EXT-X-MEDIA-SEQUENCE:0
#EXTINF:10.0,
${url}
#EXT-X-ENDLIST`;

        const blob = new Blob([m3u8Content], { type: 'application/vnd.apple.mpegurl' });
        const blobUrl = URL.createObjectURL(blob);
        
        this.hls = new Hls({
            enableWorker: true,
            debug: true,
            xhrSetup: (xhr, segmentUrl) => {
                xhr.withCredentials = false;
                xhr.timeout = 30000;
                xhr.setRequestHeader('Accept', 'video/mp2t, */*');
            }
        });
        
        this.hls.loadSource(blobUrl);
        this.hls.attachMedia(this.videoPlayer);
        
        this.hls.on(Hls.Events.MANIFEST_PARSED, () => {
            console.log('Wrapped MPEG-TS playlist parsed');
            setTimeout(() => {
                this.videoPlayer.play().then(() => {
                    resolveOnce();
                    URL.revokeObjectURL(blobUrl);
                }).catch(() => {
                    resolveOnce();
                    URL.revokeObjectURL(blobUrl);
                });
            }, 200);
        });
        
        this.hls.on(Hls.Events.ERROR, (event, data) => {
            if (data.fatal) {
                URL.revokeObjectURL(blobUrl);
                rejectOnce(new Error('MPEG-TS stream format not supported - may need to be served as HLS playlist'));
            }
        });
    }

    tryNativePlayback(url, resolveOnce, rejectOnce) {
        // Clear any previous source
        this.videoPlayer.src = '';
        this.videoPlayer.load();
        
        // Set source - browser will try to play it natively
        this.videoPlayer.src = url;
        
        const onCanPlay = () => {
            console.log('Video can play, starting playback...');
            this.videoPlayer.play().then(() => {
                resolveOnce();
            }).catch(err => {
                console.warn('Autoplay failed, but stream is ready:', err);
                // Try unmuting and playing again
                this.videoPlayer.muted = false;
                this.videoPlayer.play().then(() => {
                    resolveOnce();
                }).catch(() => {
                    // Stream is ready even if autoplay fails
                    resolveOnce();
                });
            });
        };

        const onLoadedMetadata = () => {
            console.log('Video metadata loaded');
            // Also try to play when metadata is loaded
            if (this.videoPlayer.readyState >= 2) {
                onCanPlay();
            }
        };

        const onError = (e) => {
            const error = this.videoPlayer.error;
            let errorMsg = 'Failed to load video stream';
            if (error) {
                switch (error.code) {
                    case error.MEDIA_ERR_ABORTED:
                        errorMsg = 'Video playback aborted';
                        break;
                    case error.MEDIA_ERR_NETWORK:
                        errorMsg = 'Network error loading stream';
                        break;
                    case error.MEDIA_ERR_DECODE:
                        errorMsg = 'Video decode error - format may not be supported by browser';
                        break;
                    case error.MEDIA_ERR_SRC_NOT_SUPPORTED:
                        errorMsg = 'Video format not supported - MPEG-TS may require server-side transcoding';
                        break;
                }
            }
            console.error('Video error:', errorMsg, error);
            rejectOnce(new Error(errorMsg));
        };

        // Remove any existing listeners first
        this.videoPlayer.removeEventListener('canplay', onCanPlay);
        this.videoPlayer.removeEventListener('loadedmetadata', onLoadedMetadata);
        this.videoPlayer.removeEventListener('error', onError);

        // Add new listeners
        this.videoPlayer.addEventListener('canplay', onCanPlay, { once: true });
        this.videoPlayer.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
        this.videoPlayer.addEventListener('error', onError, { once: true });
        
        // Force load
        this.videoPlayer.load();
    }

    stopPlayback() {
        if (this.mpegtsPlayer) {
            this.mpegtsPlayer.destroy();
            this.mpegtsPlayer = null;
        }
        this.videoPlayer.pause();
        this.videoPlayer.src = '';
        this.videoPlayer.load();
    }
    
    // ============ Multiview Functions ============
    
    toggleMultiview() {
        this.isMultiviewMode = !this.isMultiviewMode;
        
        if (this.isMultiviewMode) {
            // Switch to multiview
            this.playerWrapper.style.display = 'none';
            this.multiViewGrid.style.display = 'grid';
            this.toggleMultiviewBtn.textContent = 'Exit Multiview';
            this.toggleMultiviewBtn.classList.add('active');
            
            // Start in "mute all" until user picks an audio slot
            this.activeMultiviewAudioSlot = null;
            this.applyMultiviewAudioState();
            
            // Stop single player
            this.stopPlayback();
            
            // Mark first slot as active by default
            this.selectMultiviewSlot(0);
            
            this.showToast('Multiview enabled. Pick a slot audio (🔇/🔊), then select channels.', 'success');
        } else {
            // Switch to single view
            this.multiViewGrid.style.display = 'none';
            this.playerWrapper.style.display = 'block';
            this.toggleMultiviewBtn.textContent = 'Multiview (4)';
            this.toggleMultiviewBtn.classList.remove('active');
            
            // Stop all multiview players
            this.stopAllMultiviewPlayers();
            
            this.showToast('Single view mode restored', 'success');
        }
    }
    
    selectMultiviewSlot(index) {
        if (!this.isMultiviewMode) return;
        
        this.activeMultiviewSlot = index;
        
        // Highlight active slot
        this.multiviewSlots.forEach((slot, i) => {
            if (i === index) {
                slot.classList.add('active');
            } else {
                slot.classList.remove('active');
            }
        });

        // Tie EPG + channel highlight to the active slot
        const channel = this.multiviewChannels[index];
        if (channel) {
            this.setCurrentChannel(channel);
        }
    }
    
    async loadChannelIntoMultiviewSlot(channel, slotIndex) {
        if (slotIndex < 0 || slotIndex >= 4) return;

        this.addRecent(channel.id);
        
        const video = this.multiviewVideos[slotIndex];
        const overlay = this.multiviewOverlays[slotIndex];
        const label = this.multiviewLabels[slotIndex];

        // Ensure muted defaults until user explicitly selects audio
        video.muted = true;
        
        // Destroy existing player if any
        if (this.multiviewPlayers[slotIndex]) {
            this.multiviewPlayers[slotIndex].destroy();
            this.multiviewPlayers[slotIndex] = null;
        }
        
        // Store channel
        this.multiviewChannels[slotIndex] = channel;

        // Keep app "current channel" aligned with the active slot (for EPG + keyboard navigation)
        this.setCurrentChannel(channel);
        
        // Update label
        label.textContent = channel.name;
        
        // Show overlay
        overlay.textContent = 'Loading...';
        overlay.classList.remove('hidden');
        
        try {
            // Create new mpegts.js player for this slot (same config as single player)
            if (typeof mpegts !== 'undefined' && mpegts.getFeatureList().mseLivePlayback) {
                const profile = this.getEffectiveProfileName(channel);
                const config = this.getMpegtsPlayerConfig(channel.url, profile);
                const player = mpegts.createPlayer(config);
                
                player.attachMediaElement(video);
                player.load();
                
                // Suppress non-critical errors
                player.on(mpegts.Events.ERROR, (errorType, errorDetail) => {
                    console.warn(`Multiview slot ${slotIndex} warning:`, errorDetail);
                });
                
                this.multiviewPlayers[slotIndex] = player;
                
                // Play when ready
                setTimeout(() => {
                    video.play().then(() => {
                        overlay.classList.add('hidden');
                        this.applyMultiviewAudioState();
                    }).catch(() => {
                        // Muted, so autoplay should work; if not, hide anyway
                        overlay.classList.add('hidden');
                        this.applyMultiviewAudioState();
                    });
                }, 200);
            } else {
                throw new Error('MPEG-TS not supported');
            }
        } catch (error) {
            console.error(`Error loading channel into multiview slot ${slotIndex}:`, error);
            overlay.textContent = 'Error loading stream';
        }
    }
    
    stopAllMultiviewPlayers() {
        this.activeMultiviewAudioSlot = null;

        for (let i = 0; i < 4; i++) {
            if (this.multiviewPlayers[i]) {
                this.multiviewPlayers[i].destroy();
                this.multiviewPlayers[i] = null;
            }
            const video = this.multiviewVideos[i];
            video.pause();
            video.src = '';
            video.load();
            video.muted = true;
            
            this.multiviewChannels[i] = null;
            this.multiviewLabels[i].textContent = `Slot ${i + 1}`;
            this.multiviewOverlays[i].textContent = 'Click a channel to load';
            this.multiviewOverlays[i].classList.remove('hidden');
        }

        this.applyMultiviewAudioState();
    }
    
    setMultiviewAudioSlot(slotIndex) {
        if (!this.isMultiviewMode) return;

        // Toggle behavior: click same slot again => mute all
        if (this.activeMultiviewAudioSlot === slotIndex) {
            this.activeMultiviewAudioSlot = null;
        } else {
            this.activeMultiviewAudioSlot = slotIndex;
        }

        this.applyMultiviewAudioState();

        if (this.activeMultiviewAudioSlot === null) {
            this.showToast('Multiview audio muted', 'info');
        } else {
            const ch = this.multiviewChannels[this.activeMultiviewAudioSlot];
            this.showToast(`Audio: ${ch ? ch.name : `Slot ${this.activeMultiviewAudioSlot + 1}`}`, 'success');
        }
    }

    applyMultiviewAudioState() {
        if (!this.multiviewVideos || this.multiviewVideos.length !== 4) return;

        for (let i = 0; i < 4; i++) {
            const isActive = this.activeMultiviewAudioSlot === i;
            const video = this.multiviewVideos[i];
            const btn = this.multiviewAudioButtons?.[i];

            // Only unmute one slot at a time
            video.muted = !isActive;

            if (btn) {
                btn.textContent = isActive ? '🔊' : '🔇';
                btn.classList.toggle('is-audio-active', isActive);
            }
        }
    }

    toggleFullscreenLayout() {
        document.body.classList.toggle('is-fullscreen-layout');
        
        if (document.body.classList.contains('is-fullscreen-layout')) {
            this.fullscreenLayoutBtn.textContent = 'Exit Fullscreen Layout';
            this.showToast('Fullscreen layout enabled', 'success');
        } else {
            this.fullscreenLayoutBtn.textContent = 'Fullscreen Layout';
            this.showToast('Fullscreen layout disabled', 'success');
        }
    }

    setCurrentChannel(channel) {
        this.currentChannel = channel;

        const display = this.getChannelDisplay(channel);
        this.currentChannelName.textContent = display.name;
        this.currentChannelInfo.textContent = `${display.category || 'Uncategorized'} • ${channel.streamType || 'Stream'}`;

        // Update now playing header
        if (this.nowPlayingTitle) this.nowPlayingTitle.textContent = display.name;
        if (this.nowPlayingSub) {
            const nowNext = this.getNowNextPlain(channel);
            this.nowPlayingSub.textContent = nowNext || `${display.category || 'Uncategorized'} • ${channel.streamType || 'Stream'}`;
        }

        // Update channel list highlighting
        document.querySelectorAll('.channel-item').forEach(item => {
            item.classList.remove('active');
            if (item.dataset.channelId === channel.id) {
                item.classList.add('active');
            }
        });

        // Update EPG
        this.updateEPGDisplay(channel);
    }

    updateEPGDisplay(channel) {
        if (!this.epgData) {
            this.epgContent.innerHTML = '<p class="empty-state">No EPG data available</p>';
            return;
        }

        let programs = null;
        
        // Try aligned programs first
        if (this.epgData.aligned) {
            programs = this.epgData.aligned.get(channel.id);
        }
        
        // If no aligned programs, try direct lookup by tvg-id
        if (!programs || programs.length === 0) {
            if (channel.tvgId && this.epgData.programs) {
                programs = this.epgData.programs[channel.tvgId] || [];
            }
        }
        
        // If still nothing, try fuzzy name matching
        if ((!programs || programs.length === 0) && channel.name && this.epgData.programs) {
            const matchedChannel = this.epgParser.findChannelByName(channel.name);
            if (matchedChannel) {
                programs = this.epgData.programs[matchedChannel.id] || [];
            }
        }
        
        if (!programs || programs.length === 0) {
            this.epgContent.innerHTML = '<p class="empty-state">No EPG programs found for this channel</p>';
            return;
        }

        const now = Date.now();
        const upcomingPrograms = programs
            .filter(prog => prog.stop >= now)
            .slice(0, 10);

        if (upcomingPrograms.length === 0) {
            this.epgContent.innerHTML = '<p class="empty-state">No upcoming programs</p>';
            return;
        }

        this.epgContent.innerHTML = upcomingPrograms.map(prog => {
            const startTime = this.epgParser.formatProgramTime(prog.start);
            const endTime = this.epgParser.formatProgramTime(prog.stop);
            const duration = this.epgParser.getProgramDuration(prog);
            const isCurrent = prog.start <= now && prog.stop >= now;
            
            return `
                <div class="epg-program ${isCurrent ? 'current' : ''}">
                    <div class="epg-program-time">${startTime} - ${endTime} (${duration} min)</div>
                    <div class="epg-program-title">${this.escapeHtml(prog.title)}</div>
                    ${prog.description ? `<div class="epg-program-desc">${this.escapeHtml(prog.description)}</div>` : ''}
                </div>
            `;
        }).join('');
    }

    showOverlay() {
        this.playerOverlay.style.display = 'flex';
        this.playerOverlay.classList.remove('hidden');
    }

    hideOverlay() {
        // Delay hiding to ensure smooth transition
        setTimeout(() => {
            if (this.videoPlayer.readyState >= 3 && !this.videoPlayer.paused) {
                this.playerOverlay.classList.add('hidden');
                setTimeout(() => {
                    if (this.playerOverlay.classList.contains('hidden')) {
                        this.playerOverlay.style.display = 'none';
                    }
                }, 300);
            }
        }, 500);
    }

    onVideoLoadStart() {
        this.showOverlay();
    }

    onVideoError(event) {
        // Suppress format errors - they're usually non-fatal
        const error = this.videoPlayer.error;
        if (error) {
            // Only show critical errors that actually stop playback
            if (error.code === error.MEDIA_ERR_NETWORK) {
                console.warn('Network error (stream may recover)');
                // Don't show toast for network errors - stream usually recovers
            } else if (error.code === error.MEDIA_ERR_DECODE || error.code === error.MEDIA_ERR_SRC_NOT_SUPPORTED) {
                // Suppress format errors - mpegts.js handles them
                console.log('Format warning (ignored - mpegts.js handles it)');
                return; // Don't show error
            } else if (error.code === error.MEDIA_ERR_ABORTED) {
                // User action, don't show error
                return;
            }
        }
        // Only show if it's a real critical error
        console.warn('Video error (non-critical):', event);
    }

    toggleSidebar() {
        this.sidebar.classList.toggle('collapsed');
    }

    // EPG toggle removed - EPG is now always visible in sidebar

    clearAll() {
        // Stop all playback modes
        this.stopPlayback();
        this.stopAllMultiviewPlayers();
        
        // Exit multiview if active
        if (this.isMultiviewMode) {
            this.isMultiviewMode = false;
            this.multiViewGrid.style.display = 'none';
            this.playerWrapper.style.display = 'block';
            this.toggleMultiviewBtn.textContent = 'Multiview (4)';
            this.toggleMultiviewBtn.classList.remove('active');
        }

        this.channels = [];
        this.filteredChannels = [];
        this.currentChannel = null;
        this.epgData = null;
        this.m3uInput.value = '';
        this.epgInput.value = '';
        this.categoryFilter.innerHTML = '<option value="">All Categories</option>';
        this.searchInput.value = '';
        this.channelsList.innerHTML = '<p class="empty-state">Load an M3U playlist to get started</p>';
        this.currentChannelName.textContent = 'No channel selected';
        this.currentChannelInfo.textContent = 'Select a channel from the sidebar';
        if (this.nowPlayingTitle) this.nowPlayingTitle.textContent = 'No channel selected';
        if (this.nowPlayingSub) this.nowPlayingSub.textContent = 'Select a channel from the sidebar';
        if (this.epgContent) {
            this.epgContent.innerHTML = '<p class="empty-state">EPG will appear here when available</p>';
        }
        this.streamValidator.clearCache();
    }

    showLoading(show) {
        this.loading.style.display = show ? 'flex' : 'none';
        // Reset cancel flag when showing loading
        if (show) {
            this.isLoadingCancelled = false;
        }
    }

    showToast(message, type = 'info') {
        this.toast.textContent = message;
        this.toast.className = `toast show ${type}`;
        
        setTimeout(() => {
            this.toast.classList.remove('show');
        }, 5000);
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.app = new M3UPlayerApp();
});

