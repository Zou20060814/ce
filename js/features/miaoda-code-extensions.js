/**
 * extensions.js - 传讯网站扩展功能模块
 * 包含：朋友圈、红包/转账、音乐卡片、定位消息、多窗口同步
 * 全部兼容现有主题系统与localforage存储
 */
(function() {
    'use strict';

    // ========== 工具函数 ==========
    const ExtUtils = {
        // 生成唯一ID
        uid() {
            return 'ext_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        },
        // 格式化时间
        formatTime(ts) {
            const d = new Date(ts);
            const now = new Date();
            const isToday = d.toDateString() === now.toDateString();
            const isYesterday = new Date(now - 86400000).toDateString() === d.toDateString();
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            if (isToday) return `${hh}:${mm}`;
            if (isYesterday) return `昨天 ${hh}:${mm}`;
            return `${d.getMonth()+1}/${d.getDate()} ${hh}:${mm}`;
        },
        // 格式化完整日期
        formatFullTime(ts) {
            const d = new Date(ts);
            return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
        },
        // 转义HTML
        escapeHtml(str) {
            const div = document.createElement('div');
            div.textContent = str;
            return div.innerHTML;
        },
        // 获取当前主题色
        getAccentColor() {
            return getComputedStyle(document.documentElement).getPropertyValue('--accent-color').trim() || '#c5a47e';
        },
        // 显示提示
        toast(msg, icon = 'info') {
            let t = document.getElementById('ext-toast');
            if (!t) {
                t = document.createElement('div');
                t.id = 'ext-toast';
                t.className = 'window-sync-toast';
                document.body.appendChild(t);
            }
            t.innerHTML = `<i class="fas fa-${icon}"></i> ${this.escapeHtml(msg)}`;
            t.classList.add('show');
            clearTimeout(t._timer);
            t._timer = setTimeout(() => t.classList.remove('show'), 2000);
        },
        // 读取文件为DataURL
        fileToDataURL(file) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = e => resolve(e.target.result);
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });
        },
        // 压缩图片
        async compressImage(file, maxSize = 800, quality = 0.7) {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    let { width, height } = img;
                    if (width > maxSize || height > maxSize) {
                        const ratio = Math.min(maxSize / width, maxSize / height);
                        width = Math.round(width * ratio);
                        height = Math.round(height * ratio);
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    resolve(canvas.toDataURL('image/jpeg', quality));
                };
                img.onerror = () => resolve(null);
                img.src = URL.createObjectURL(file);
            });
        }
    };

    // ========== 本地存储封装 ==========
    const ExtStore = {
        async get(key, def) {
            try {
                const v = await localforage.getItem('ext_' + key);
                return v === null ? def : v;
            } catch(e) { return def; }
        },
        async set(key, val) {
            try {
                await localforage.setItem('ext_' + key, val);
                // 通知其他窗口
                MultiWindow.broadcast({ type: 'store_change', key });
            } catch(e) {}
        }
    };

    // ========== 多窗口同步模块 ==========
    const MultiWindow = {
        channel: null,
        windowId: null,
        isPopup: false,
        unreadCount: 0,

        init() {
            this.windowId = ExtUtils.uid();
            // 检测是否在popup窗口中
            this.isPopup = window.opener !== null && window.opener !== window;
            if (this.isPopup) {
                document.body.classList.add('is-popup-window');
            }

            // BroadcastChannel 通信
            if ('BroadcastChannel' in window) {
                this.channel = new BroadcastChannel('zlove_ext_channel');
                this.channel.onmessage = (e) => this.handleMessage(e.data);
            }

            // localStorage 事件兜底
            window.addEventListener('storage', (e) => {
                if (e.key && e.key.startsWith('ext_')) {
                    this.handleMessage({ type: 'store_change', key: e.key.replace('ext_', '') });
                }
            });

            // 页面可见性变化时清除未读
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) {
                    this.unreadCount = 0;
                    this.updateBadge();
                }
            });
        },

        broadcast(data) {
            data.from = this.windowId;
            data.timestamp = Date.now();
            if (this.channel) {
                this.channel.postMessage(data);
            }
        },

        handleMessage(data) {
            if (data.from === this.windowId) return;
            switch(data.type) {
                case 'store_change':
                    // 数据变化，刷新对应模块
                    if (data.key === 'moments') Moments.render();
                    if (data.key === 'messages') this.handleNewMessage(data);
                    break;
                case 'new_message':
                    this.handleNewMessage(data);
                    break;
                case 'theme_change':
                    // 主题变化已由CSS变量自动处理
                    break;
            }
        },

        handleNewMessage(data) {
            if (document.hidden) {
                this.unreadCount++;
                this.updateBadge();
            } else {
                ExtUtils.toast('新消息', 'comment');
            }
        },

        updateBadge() {
            const badge = document.getElementById('ext-unread-badge');
            if (!badge) return;
            if (this.unreadCount > 0) {
                badge.textContent = this.unreadCount > 99 ? '99+' : this.unreadCount;
                badge.classList.add('show');
            } else {
                badge.classList.remove('show');
            }
        },

        // 打开独立会话窗口
        openPopup(sessionId) {
            const url = window.location.pathname + '?popup=1&sid=' + encodeURIComponent(sessionId || '');
            const win = window.open(url, '_blank', 'width=420,height=720,resizable=yes,scrollbars=no');
            if (win) {
                ExtUtils.toast('已打开独立窗口', 'external-link-alt');
            } else {
                ExtUtils.toast('请允许弹出窗口', 'exclamation-triangle');
            }
        }
    };

    // ========== 聊天消息扩展模块 ==========
    const ChatExt = {
        // 扩展消息列表
        messages: [],

        async init() {
            this.messages = await ExtStore.get('messages', []);
            this.injectEntryButtons();
            this.renderAll();
        },

        // 在更多面板中注入入口按钮
        injectEntryButtons() {
            // 检查是否已有扩展按钮
            const panel = document.getElementById('collapsed-extras-panel');
            if (!panel) return;

            const grid = panel.querySelector('.collapsed-extras-inner > div[style*="grid"]');
            if (!grid) return;

            // 检查是否已注入
            if (grid.querySelector('[data-ext-entry]')) return;

            const buttons = [
                { id: 'ext-moments-btn', icon: 'images', title: '朋友圈', onclick: 'window.Extensions && window.Extensions.Moments.open()' },
                { id: 'ext-redpacket-btn', icon: 'gift', title: '红包', onclick: 'window.Extensions && window.Extensions.RedPacket.openSend()' },
                { id: 'ext-transfer-btn', icon: 'money-bill-wave', title: '转账', onclick: 'window.Extensions && window.Extensions.Transfer.openSend()' },
                { id: 'ext-music-btn', icon: 'music', title: '音乐', onclick: 'window.Extensions && window.Extensions.MusicCard.openSend()' },
                { id: 'ext-location-btn', icon: 'map-marker-alt', title: '定位', onclick: 'window.Extensions && window.Extensions.Location.openSend()' },
                { id: 'ext-popup-btn', icon: 'external-link-alt', title: '独立窗口', onclick: 'window.Extensions && window.Extensions.MultiWindow.openPopup()', extraClass: 'multiwindow-btn' }
            ];

            buttons.forEach(b => {
                const btn = document.createElement('button');
                btn.className = 'collapsed-extra-btn ext-new' + (b.extraClass ? ' ' + b.extraClass : '');
                btn.id = b.id;
                btn.title = b.title;
                btn.setAttribute('data-ext-entry', '1');
                btn.setAttribute('onclick', b.onclick);
                btn.innerHTML = `<i class="fas fa-${b.icon}"></i>`;
                if (b.id === 'ext-popup-btn') {
                    btn.innerHTML += '<span class="multiwindow-badge" id="ext-unread-badge"></span>';
                }
                grid.appendChild(btn);
            });
        },

        // 渲染所有扩展消息
        renderAll() {
            const container = document.getElementById('chat-container');
            if (!container) return;

            // 清除旧的扩展消息
            container.querySelectorAll('[data-ext-msg]').forEach(el => el.remove());

            // 按时间排序插入
            const sorted = [...this.messages].sort((a, b) => a.timestamp - b.timestamp);
            sorted.forEach(msg => this.renderMessage(msg, false));
        },

        // 渲染单条消息
        renderMessage(msg, animate = true) {
            const container = document.getElementById('chat-container');
            if (!container) return;

            const isSent = msg.sender === 'me';
            const wrapper = document.createElement('div');
            wrapper.className = 'message-row ' + (isSent ? 'message-row-sent' : 'message-row-received');
            wrapper.setAttribute('data-ext-msg', msg.id);
            wrapper.setAttribute('data-ext-type', msg.type);
            wrapper.style.cssText = `display:flex;align-items:flex-end;gap:8px;margin-bottom:10px;${isSent ? 'justify-content:flex-end;' : ''}`;

            let content = '';
            switch(msg.type) {
                case 'redpacket':
                    content = this.renderRedPacket(msg);
                    break;
                case 'transfer':
                    content = this.renderTransfer(msg);
                    break;
                case 'music':
                    content = this.renderMusic(msg);
                    break;
                case 'location':
                    content = this.renderLocation(msg);
                    break;
            }

            // 头像
            const avatarHtml = isSent
                ? `<div style="width:32px;height:32px;border-radius:50%;background:var(--border-color);flex-shrink:0;display:flex;align-items:center;justify-content:center;overflow:hidden;"><i class="fas fa-user" style="font-size:12px;color:var(--text-secondary);"></i></div>`
                : `<div style="width:32px;height:32px;border-radius:50%;background:rgba(var(--accent-color-rgb),0.12);flex-shrink:0;display:flex;align-items:center;justify-content:center;overflow:hidden;"><i class="fas fa-user" style="font-size:12px;color:var(--accent-color);"></i></div>`;

            if (isSent) {
                wrapper.innerHTML = content + avatarHtml;
            } else {
                wrapper.innerHTML = avatarHtml + content;
            }

            if (animate) {
                wrapper.style.opacity = '0';
                wrapper.style.transform = 'translateY(10px)';
                wrapper.style.transition = 'all 0.3s ease';
            }

            container.appendChild(wrapper);

            if (animate) {
                requestAnimationFrame(() => {
                    wrapper.style.opacity = '1';
                    wrapper.style.transform = 'translateY(0)';
                });
            }

            // 绑定事件
            this.bindMessageEvents(wrapper, msg);

            // 滚动到底部
            this.scrollToBottom();

            return wrapper;
        },

        renderRedPacket(msg) {
            const opened = msg.opened;
            return `<div class="message message-sent message-redpacket ${opened ? 'opened' : ''}" data-action="open-redpacket" data-id="${msg.id}" style="max-width:240px;">
                <div class="rp-card">
                    <div class="rp-top">
                        <div class="rp-icon"><i class="fas fa-gift"></i></div>
                        <div>
                            <div class="rp-title">${ExtUtils.escapeHtml(msg.sender === 'me' ? '我' : '对方')}发了一个红包</div>
                            <div class="rp-blessing">${ExtUtils.escapeHtml(msg.blessing || '恭喜发财，大吉大利')}</div>
                        </div>
                    </div>
                    ${opened ? `<div class="rp-amount">¥${msg.amount}</div>` : ''}
                    <div class="rp-bottom">
                        <span>微信红包</span>
                        ${opened ? '' : '<span>点击拆开</span>'}
                    </div>
                </div>
            </div>`;
        },

        renderTransfer(msg) {
            const received = msg.received;
            return `<div class="message message-sent message-transfer ${received ? 'received' : ''}" data-action="open-transfer" data-id="${msg.id}" style="max-width:240px;">
                <div class="tf-card">
                    <div class="tf-top">
                        <div class="tf-icon"><i class="fas fa-money-bill-wave"></i></div>
                        <div class="tf-title">转账</div>
                    </div>
                    <div class="tf-amount">¥${msg.amount}</div>
                    <div class="tf-remark">${ExtUtils.escapeHtml(msg.remark || '转账')}</div>
                    <div class="tf-bottom">
                        <span>${ExtUtils.formatTime(msg.timestamp)}</span>
                        ${received ? '' : '<span>待收款</span>'}
                    </div>
                </div>
            </div>`;
        },

        renderMusic(msg) {
            const playing = msg.playing;
            return `<div class="message message-sent message-music ${playing ? 'playing' : ''}" data-action="play-music" data-id="${msg.id}" style="max-width:260px;">
                <div class="music-card">
                    <div class="music-cover">
                        ${msg.cover ? `<img src="${msg.cover}" alt="">` : `<i class="fas fa-music"></i>`}
                        ${playing ? '<i class="fas fa-pause music-play-icon"></i>' : ''}
                    </div>
                    <div class="music-info">
                        <div class="music-title">${ExtUtils.escapeHtml(msg.title || '未知歌曲')}</div>
                        <div class="music-artist">${ExtUtils.escapeHtml(msg.artist || '未知歌手')}</div>
                    </div>
                    <button class="music-play-btn" onclick="event.stopPropagation();window.Extensions && window.Extensions.MusicCard.toggle('${msg.id}')">
                        <i class="fas fa-${playing ? 'pause' : 'play'}"></i>
                    </button>
                </div>
            </div>`;
        },

        renderLocation(msg) {
            return `<div class="message message-sent message-location" data-action="open-location" data-id="${msg.id}" style="max-width:240px;">
                <div class="loc-card">
                    <div class="loc-map">
                        <i class="fas fa-map-marker-alt loc-pin"></i>
                    </div>
                    <div class="loc-info">
                        <div class="loc-name"><i class="fas fa-map-marker-alt"></i>${ExtUtils.escapeHtml(msg.name || '位置')}</div>
                        <div class="loc-address">${ExtUtils.escapeHtml(msg.address || '')}</div>
                    </div>
                </div>
            </div>`;
        },

        bindMessageEvents(wrapper, msg) {
            const el = wrapper.querySelector('[data-action]');
            if (!el) return;
            el.addEventListener('click', () => {
                const action = el.getAttribute('data-action');
                switch(action) {
                    case 'open-redpacket':
                        RedPacket.open(msg.id);
                        break;
                    case 'open-transfer':
                        Transfer.open(msg.id);
                        break;
                    case 'play-music':
                        MusicCard.toggle(msg.id);
                        break;
                    case 'open-location':
                        Location.open(msg.id);
                        break;
                }
            });
        },

        // 添加消息
        async addMessage(msg) {
            msg.id = msg.id || ExtUtils.uid();
            msg.timestamp = msg.timestamp || Date.now();
            this.messages.push(msg);
            await ExtStore.set('messages', this.messages);
            this.renderMessage(msg, true);
            MultiWindow.broadcast({ type: 'new_message', msgId: msg.id });
            return msg;
        },

        // 更新消息
        async updateMessage(id, patch) {
            const idx = this.messages.findIndex(m => m.id === id);
            if (idx === -1) return;
            this.messages[idx] = { ...this.messages[idx], ...patch };
            await ExtStore.set('messages', this.messages);
            // 重新渲染该消息
            const oldEl = document.querySelector(`[data-ext-msg="${id}"]`);
            if (oldEl) {
                const newEl = this.renderMessage(this.messages[idx], false);
                oldEl.replaceWith(newEl);
            }
        },

        scrollToBottom() {
            const container = document.getElementById('chat-container');
            if (container) {
                setTimeout(() => { container.scrollTop = container.scrollHeight; }, 50);
            }
        }
    };

    // ========== 朋友圈模块 ==========
    const Moments = {
        moments: [],
        composeImages: [],

        async init() {
            this.moments = await ExtStore.get('moments', []);
            this.injectModal();
        },

        injectModal() {
            if (document.getElementById('moments-modal')) return;

            const html = `
            <div class="modal" id="moments-modal" style="z-index:2500;">
                <div class="modal-content">
                    <div class="moments-header">
                        <div class="moments-header-title"><i class="fas fa-images"></i> 朋友圈</div>
                        <button class="moments-post-btn" onclick="window.Extensions.Moments.openCompose()"><i class="fas fa-plus"></i> 发动态</button>
                    </div>
                    <div class="moments-list" id="moments-list"></div>
                </div>
            </div>
            <div class="modal" id="moment-compose-modal" style="z-index:2600;">
                <div class="modal-content">
                    <div class="modal-title"><i class="fas fa-edit"></i> 发动态</div>
                    <textarea class="moment-compose-textarea" id="moment-compose-text" placeholder="分享此刻的心情..."></textarea>
                    <div class="moment-compose-images" id="moment-compose-images">
                        <label class="moment-compose-add-img">
                            <i class="fas fa-image"></i>
                            <span>添加图片</span>
                            <input type="file" id="moment-compose-img-input" accept="image/*" multiple style="display:none;">
                        </label>
                    </div>
                    <div class="modal-buttons">
                        <button class="modal-btn modal-btn-secondary" onclick="window.Extensions.Moments.closeCompose()">取消</button>
                        <button class="modal-btn modal-btn-primary" onclick="window.Extensions.Moments.publish()">发布</button>
                    </div>
                </div>
            </div>`;
            document.body.insertAdjacentHTML('beforeend', html);

            // 绑定图片上传
            const imgInput = document.getElementById('moment-compose-img-input');
            if (imgInput) {
                imgInput.addEventListener('change', async (e) => {
                    const files = Array.from(e.target.files);
                    for (const file of files) {
                        if (this.composeImages.length >= 9) break;
                        const compressed = await ExtUtils.compressImage(file);
                        if (compressed) this.composeImages.push(compressed);
                    }
                    this.renderComposeImages();
                    imgInput.value = '';
                });
            }
        },

        renderComposeImages() {
            const container = document.getElementById('moment-compose-images');
            if (!container) return;
            container.innerHTML = '';
            this.composeImages.forEach((src, i) => {
                const item = document.createElement('div');
                item.className = 'moment-compose-img-item';
                item.innerHTML = `<img src="${src}" alt=""><button class="moment-compose-img-remove" onclick="window.Extensions.Moments.removeComposeImage(${i})"><i class="fas fa-times"></i></button>`;
                container.appendChild(item);
            });
            if (this.composeImages.length < 9) {
                const add = document.createElement('label');
                add.className = 'moment-compose-add-img';
                add.innerHTML = `<i class="fas fa-image"></i><span>添加图片</span><input type="file" id="moment-compose-img-input2" accept="image/*" multiple style="display:none;">`;
                container.appendChild(add);
                add.querySelector('input').addEventListener('change', async (e) => {
                    const files = Array.from(e.target.files);
                    for (const file of files) {
                        if (this.composeImages.length >= 9) break;
                        const compressed = await ExtUtils.compressImage(file);
                        if (compressed) this.composeImages.push(compressed);
                    }
                    this.renderComposeImages();
                });
            }
        },

        removeComposeImage(i) {
            this.composeImages.splice(i, 1);
            this.renderComposeImages();
        },

        open() {
            this.injectModal();
            this.render();
            const modal = document.getElementById('moments-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        openCompose() {
            this.composeImages = [];
            const text = document.getElementById('moment-compose-text');
            if (text) text.value = '';
            this.renderComposeImages();
            const modal = document.getElementById('moment-compose-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        closeCompose() {
            const modal = document.getElementById('moment-compose-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        },

        async publish() {
            const text = document.getElementById('moment-compose-text');
            const content = text ? text.value.trim() : '';
            if (!content && this.composeImages.length === 0) {
                ExtUtils.toast('说点什么吧', 'comment');
                return;
            }
            const moment = {
                id: ExtUtils.uid(),
                author: 'me',
                name: '我',
                content,
                images: [...this.composeImages],
                likes: [],
                comments: [],
                timestamp: Date.now()
            };
            this.moments.unshift(moment);
            await ExtStore.set('moments', this.moments);
            this.closeCompose();
            this.render();
            ExtUtils.toast('发布成功', 'check-circle');
        },

        async delete(id) {
            if (!confirm('确定删除这条动态吗？')) return;
            this.moments = this.moments.filter(m => m.id !== id);
            await ExtStore.set('moments', this.moments);
            this.render();
        },

        async toggleLike(id) {
            const m = this.moments.find(x => x.id === id);
            if (!m) return;
            const myName = '我';
            const idx = m.likes.indexOf(myName);
            if (idx === -1) {
                m.likes.push(myName);
            } else {
                m.likes.splice(idx, 1);
            }
            await ExtStore.set('moments', this.moments);
            this.render();
        },

        async addComment(id, text) {
            const m = this.moments.find(x => x.id === id);
            if (!m || !text.trim()) return;
            m.comments.push({
                id: ExtUtils.uid(),
                author: '我',
                text: text.trim(),
                timestamp: Date.now()
            });
            await ExtStore.set('moments', this.moments);
            this.render();
        },

        render() {
            const list = document.getElementById('moments-list');
            if (!list) return;
            if (this.moments.length === 0) {
                list.innerHTML = `<div class="moments-empty"><i class="fas fa-images"></i><p>还没有动态，发布第一条吧</p></div>`;
                return;
            }
            list.innerHTML = this.moments.map(m => {
                const imgClass = m.images.length === 1 ? 'single' : '';
                const imgsHtml = m.images.length > 0
                    ? `<div class="moment-images ${imgClass}">${m.images.map(src => `<img src="${src}" alt="" onclick="window.Extensions && window.Extensions.Moments.previewImage('${src}')">`).join('')}</div>`
                    : '';
                const likesHtml = m.likes.length > 0
                    ? `<div class="moment-likes show"><i class="fas fa-heart"></i>${m.likes.join('、')}</div>`
                    : '';
                const commentsHtml = m.comments.length > 0
                    ? `<div class="moment-comments">${m.comments.map(c => `<div class="moment-comment"><b>${ExtUtils.escapeHtml(c.author)}</b>${ExtUtils.escapeHtml(c.text)}</div>`).join('')}</div>`
                    : '';
                return `<div class="moment-item">
                    <div class="moment-top">
                        <div class="moment-avatar"><i class="fas fa-user"></i></div>
                        <div class="moment-meta">
                            <div class="moment-name">${ExtUtils.escapeHtml(m.name)}</div>
                            <div class="moment-time">${ExtUtils.formatFullTime(m.timestamp)}</div>
                        </div>
                        <button class="moment-delete" onclick="window.Extensions.Moments.delete('${m.id}')"><i class="fas fa-trash"></i></button>
                    </div>
                    ${m.content ? `<div class="moment-text">${ExtUtils.escapeHtml(m.content)}</div>` : ''}
                    ${imgsHtml}
                    <div class="moment-actions">
                        <button class="moment-action-btn ${m.likes.includes('我') ? 'liked' : ''}" onclick="window.Extensions.Moments.toggleLike('${m.id}')">
                            <i class="fas fa-heart"></i> ${m.likes.length}
                        </button>
                        <button class="moment-action-btn" onclick="this.closest('.moment-item').querySelector('.moment-comment-input-row').style.display='flex'">
                            <i class="fas fa-comment"></i> ${m.comments.length}
                        </button>
                    </div>
                    ${likesHtml}
                    ${commentsHtml}
                    <div class="moment-comment-input-row" style="display:none;">
                        <input class="moment-comment-input" placeholder="写评论..." onkeydown="if(event.key==='Enter'){window.Extensions.Moments.addComment('${m.id}',this.value);this.value='';this.parentElement.style.display='none'}">
                        <button class="moment-comment-send" onclick="window.Extensions.Moments.addComment('${m.id}',this.previousElementSibling.value);this.previousElementSibling.value='';this.parentElement.style.display='none'">发送</button>
                    </div>
                </div>`;
            }).join('');
        },

        previewImage(src) {
            // 简单预览：新窗口打开
            const w = window.open('', '_blank');
            if (w) {
                w.document.write(`<html><head><title>图片预览</title><style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#000}img{max-width:100%;max-height:100vh}</style></head><body><img src="${src}"></body></html>`);
            }
        }
    };

    // ========== 红包模块 ==========
    const RedPacket = {
        openSend() {
            this.injectSendModal();
            const modal = document.getElementById('redpacket-send-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        injectSendModal() {
            if (document.getElementById('redpacket-send-modal')) return;
            const html = `
            <div class="modal" id="redpacket-send-modal" style="z-index:2600;">
                <div class="modal-content">
                    <div class="modal-title"><i class="fas fa-gift"></i> 发红包</div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">金额</span>
                        <input class="rp-send-input" id="rp-amount-input" type="number" placeholder="0.00" min="0.01" step="0.01">
                    </div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">祝福语</span>
                        <input class="rp-send-input" id="rp-blessing-input" type="text" placeholder="恭喜发财，大吉大利" maxlength="20">
                    </div>
                    <div class="rp-send-total">实付金额：<b id="rp-total-display">¥0.00</b></div>
                    <div class="modal-buttons">
                        <button class="modal-btn modal-btn-secondary" onclick="window.Extensions.RedPacket.closeSend()">取消</button>
                        <button class="modal-btn modal-btn-primary" onclick="window.Extensions.RedPacket.send()">塞钱进红包</button>
                    </div>
                </div>
            </div>
            <div class="modal" id="redpacket-modal" style="z-index:2700;">
                <div class="modal-content">
                    <div class="rp-popup" id="rp-popup-content"></div>
                </div>
            </div>`;
            document.body.insertAdjacentHTML('beforeend', html);

            const amountInput = document.getElementById('rp-amount-input');
            if (amountInput) {
                amountInput.addEventListener('input', () => {
                    const val = parseFloat(amountInput.value) || 0;
                    document.getElementById('rp-total-display').textContent = '¥' + val.toFixed(2);
                });
            }
        },

        closeSend() {
            const modal = document.getElementById('redpacket-send-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        },

        async send() {
            const amount = parseFloat(document.getElementById('rp-amount-input').value);
            const blessing = document.getElementById('rp-blessing-input').value.trim() || '恭喜发财，大吉大利';
            if (!amount || amount <= 0) {
                ExtUtils.toast('请输入金额', 'exclamation-triangle');
                return;
            }
            await ChatExt.addMessage({
                type: 'redpacket',
                sender: 'me',
                amount: amount.toFixed(2),
                blessing,
                opened: false
            });
            this.closeSend();
            ExtUtils.toast('红包已发送', 'gift');

            // 模拟对方自动拆红包
            setTimeout(async () => {
                const msgs = ChatExt.messages.filter(m => m.type === 'redpacket' && !m.opened);
                if (msgs.length > 0) {
                    const last = msgs[msgs.length - 1];
                    await ChatExt.updateMessage(last.id, { opened: true });
                    ExtUtils.toast('对方已领取红包', 'check-circle');
                }
            }, 2000 + Math.random() * 3000);
        },

        open(id) {
            const msg = ChatExt.messages.find(m => m.id === id);
            if (!msg) return;
            this.injectSendModal();
            const popup = document.getElementById('rp-popup-content');
            const modal = document.getElementById('redpacket-modal');

            if (msg.opened) {
                popup.innerHTML = `
                    <div class="rp-popup-sender">${ExtUtils.escapeHtml(msg.sender === 'me' ? '我' : '对方')}的红包</div>
                    <div class="rp-popup-blessing">${ExtUtils.escapeHtml(msg.blessing)}</div>
                    <div class="rp-popup-amount show"><small>¥</small>${msg.amount}</div>
                    <div class="rp-popup-hint">已存入零钱</div>
                    <button class="rp-popup-close" onclick="window.Extensions.RedPacket.closePopup()">完成</button>`;
            } else {
                popup.innerHTML = `
                    <div class="rp-popup-sender">${ExtUtils.escapeHtml(msg.sender === 'me' ? '我' : '对方')}发了一个红包</div>
                    <div class="rp-popup-blessing">${ExtUtils.escapeHtml(msg.blessing)}</div>
                    <div class="rp-popup-coin" id="rp-open-coin" onclick="window.Extensions.RedPacket.openCoin('${id}')">
                        <i class="fas fa-gift"></i>
                    </div>
                    <div class="rp-popup-hint">点击拆开</div>
                    <button class="rp-popup-close" onclick="window.Extensions.RedPacket.closePopup()">取消</button>`;
            }
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        async openCoin(id) {
            const coin = document.getElementById('rp-open-coin');
            if (coin) {
                coin.classList.add('spinning');
            }
            setTimeout(async () => {
                await ChatExt.updateMessage(id, { opened: true });
                const msg = ChatExt.messages.find(m => m.id === id);
                const popup = document.getElementById('rp-popup-content');
                if (popup && msg) {
                    popup.innerHTML = `
                        <div class="rp-popup-sender">${ExtUtils.escapeHtml(msg.sender === 'me' ? '我' : '对方')}的红包</div>
                        <div class="rp-popup-blessing">${ExtUtils.escapeHtml(msg.blessing)}</div>
                        <div class="rp-popup-amount show"><small>¥</small>${msg.amount}</div>
                        <div class="rp-popup-hint">已存入零钱</div>
                        <button class="rp-popup-close" onclick="window.Extensions.RedPacket.closePopup()">完成</button>`;
                }
            }, 600);
        },

        closePopup() {
            const modal = document.getElementById('redpacket-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        }
    };

    // ========== 转账模块 ==========
    const Transfer = {
        openSend() {
            this.injectSendModal();
            const modal = document.getElementById('transfer-send-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        injectSendModal() {
            if (document.getElementById('transfer-send-modal')) return;
            const html = `
            <div class="modal" id="transfer-send-modal" style="z-index:2600;">
                <div class="modal-content">
                    <div class="modal-title"><i class="fas fa-money-bill-wave"></i> 转账</div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">金额</span>
                        <input class="rp-send-input" id="tf-amount-input" type="number" placeholder="0.00" min="0.01" step="0.01">
                    </div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">备注</span>
                        <input class="rp-send-input" id="tf-remark-input" type="text" placeholder="转账说明（选填）" maxlength="20">
                    </div>
                    <div class="modal-buttons">
                        <button class="modal-btn modal-btn-secondary" onclick="window.Extensions.Transfer.closeSend()">取消</button>
                        <button class="modal-btn modal-btn-primary" onclick="window.Extensions.Transfer.send()">确认转账</button>
                    </div>
                </div>
            </div>`;
            document.body.insertAdjacentHTML('beforeend', html);
        },

        closeSend() {
            const modal = document.getElementById('transfer-send-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        },

        async send() {
            const amount = parseFloat(document.getElementById('tf-amount-input').value);
            const remark = document.getElementById('tf-remark-input').value.trim() || '转账';
            if (!amount || amount <= 0) {
                ExtUtils.toast('请输入金额', 'exclamation-triangle');
                return;
            }
            await ChatExt.addMessage({
                type: 'transfer',
                sender: 'me',
                amount: amount.toFixed(2),
                remark,
                received: false
            });
            this.closeSend();
            ExtUtils.toast('转账已发送', 'money-bill-wave');

            // 模拟对方收款
            setTimeout(async () => {
                const msgs = ChatExt.messages.filter(m => m.type === 'transfer' && !m.received);
                if (msgs.length > 0) {
                    const last = msgs[msgs.length - 1];
                    await ChatExt.updateMessage(last.id, { received: true });
                    ExtUtils.toast('对方已收款', 'check-circle');
                }
            }, 3000 + Math.random() * 4000);
        },

        open(id) {
            const msg = ChatExt.messages.find(m => m.id === id);
            if (!msg) return;
            ExtUtils.toast(msg.received ? `转账 ¥${msg.amount} 已收款` : `转账 ¥${msg.amount} 待收款`, 'money-bill-wave');
        }
    };

    // ========== 音乐卡片模块 ==========
    const MusicCard = {
        currentPlayingId: null,

        openSend() {
            this.injectSendModal();
            const modal = document.getElementById('music-send-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        injectSendModal() {
            if (document.getElementById('music-send-modal')) return;
            const html = `
            <div class="modal" id="music-send-modal" style="z-index:2600;">
                <div class="modal-content">
                    <div class="modal-title"><i class="fas fa-music"></i> 发送音乐</div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">歌名</span>
                        <input class="rp-send-input" id="music-title-input" type="text" placeholder="歌曲名称" maxlength="30">
                    </div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">歌手</span>
                        <input class="rp-send-input" id="music-artist-input" type="text" placeholder="歌手名称" maxlength="20">
                    </div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">链接</span>
                        <input class="rp-send-input" id="music-url-input" type="text" placeholder="音频链接（选填，mp3/m4a）">
                    </div>
                    <div class="modal-buttons">
                        <button class="modal-btn modal-btn-secondary" onclick="window.Extensions.MusicCard.closeSend()">取消</button>
                        <button class="modal-btn modal-btn-primary" onclick="window.Extensions.MusicCard.send()">发送</button>
                    </div>
                </div>
            </div>`;
            document.body.insertAdjacentHTML('beforeend', html);
        },

        closeSend() {
            const modal = document.getElementById('music-send-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        },

        async send() {
            const title = document.getElementById('music-title-input').value.trim();
            const artist = document.getElementById('music-artist-input').value.trim();
            const url = document.getElementById('music-url-input').value.trim();
            if (!title) {
                ExtUtils.toast('请输入歌名', 'exclamation-triangle');
                return;
            }
            await ChatExt.addMessage({
                type: 'music',
                sender: 'me',
                title,
                artist: artist || '未知歌手',
                url: url || '',
                cover: '',
                playing: false
            });
            this.closeSend();
            // 清空输入
            document.getElementById('music-title-input').value = '';
            document.getElementById('music-artist-input').value = '';
            document.getElementById('music-url-input').value = '';
            ExtUtils.toast('音乐已发送', 'music');
        },

        toggle(id) {
            const msg = ChatExt.messages.find(m => m.id === id);
            if (!msg) return;

            // 停止当前播放
            if (this.currentPlayingId && this.currentPlayingId !== id) {
                const prev = ChatExt.messages.find(m => m.id === this.currentPlayingId);
                if (prev) ChatExt.updateMessage(this.currentPlayingId, { playing: false });
            }

            const willPlay = !msg.playing;
            ChatExt.updateMessage(id, { playing: willPlay });

            if (willPlay) {
                this.currentPlayingId = id;
                // 尝试使用现有audio元素播放
                const audio = document.getElementById('audio');
                if (audio && msg.url) {
                    audio.src = msg.url;
                    audio.play().catch(() => {});
                }
                ExtUtils.toast(`正在播放：${msg.title}`, 'music');
                // 模拟播放结束
                setTimeout(() => {
                    if (this.currentPlayingId === id) {
                        ChatExt.updateMessage(id, { playing: false });
                        this.currentPlayingId = null;
                    }
                }, 30000);
            } else {
                this.currentPlayingId = null;
                const audio = document.getElementById('audio');
                if (audio) audio.pause();
            }
        }
    };

    // ========== 定位消息模块 ==========
    const Location = {
        openSend() {
            this.injectSendModal();
            const modal = document.getElementById('location-send-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        injectSendModal() {
            if (document.getElementById('location-send-modal')) return;
            const html = `
            <div class="modal" id="location-send-modal" style="z-index:2600;">
                <div class="modal-content">
                    <div class="modal-title"><i class="fas fa-map-marker-alt"></i> 发送位置</div>
                    <div class="loc-send-map-preview">
                        <i class="fas fa-map-marker-alt"></i>
                    </div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">地点</span>
                        <input class="rp-send-input" id="loc-name-input" type="text" placeholder="地点名称" maxlength="30">
                    </div>
                    <div class="rp-send-row">
                        <span class="rp-send-label">地址</span>
                        <input class="rp-send-input" id="loc-address-input" type="text" placeholder="详细地址（选填）" maxlength="50">
                    </div>
                    <div class="modal-buttons">
                        <button class="modal-btn modal-btn-secondary" onclick="window.Extensions.Location.closeSend()">取消</button>
                        <button class="modal-btn modal-btn-primary" onclick="window.Extensions.Location.send()">发送</button>
                    </div>
                </div>
            </div>
            <div class="modal" id="location-modal" style="z-index:2700;">
                <div class="modal-content">
                    <div class="loc-detail-map"><i class="fas fa-map-marker-alt loc-detail-pin"></i></div>
                    <div class="loc-detail-info">
                        <div class="loc-detail-name"><i class="fas fa-map-marker-alt"></i> <span id="loc-detail-name"></span></div>
                        <div class="loc-detail-address" id="loc-detail-address"></div>
                        <div class="loc-detail-coords" id="loc-detail-coords"></div>
                    </div>
                    <div class="modal-buttons">
                        <button class="modal-btn modal-btn-secondary" onclick="window.Extensions.Location.closeDetail()">关闭</button>
                    </div>
                </div>
            </div>`;
            document.body.insertAdjacentHTML('beforeend', html);
        },

        closeSend() {
            const modal = document.getElementById('location-send-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        },

        async send() {
            const name = document.getElementById('loc-name-input').value.trim();
            const address = document.getElementById('loc-address-input').value.trim();
            if (!name) {
                ExtUtils.toast('请输入地点名称', 'exclamation-triangle');
                return;
            }
            // 生成随机坐标
            const lat = (30 + Math.random() * 10).toFixed(6);
            const lng = (110 + Math.random() * 10).toFixed(6);
            await ChatExt.addMessage({
                type: 'location',
                sender: 'me',
                name,
                address: address || '',
                lat,
                lng
            });
            this.closeSend();
            document.getElementById('loc-name-input').value = '';
            document.getElementById('loc-address-input').value = '';
            ExtUtils.toast('位置已发送', 'map-marker-alt');
        },

        open(id) {
            const msg = ChatExt.messages.find(m => m.id === id);
            if (!msg) return;
            this.injectSendModal();
            document.getElementById('loc-detail-name').textContent = msg.name;
            document.getElementById('loc-detail-address').textContent = msg.address || '暂无详细地址';
            document.getElementById('loc-detail-coords').textContent = `坐标：${msg.lat}, ${msg.lng}`;
            const modal = document.getElementById('location-modal');
            if (modal && typeof showModal === 'function') showModal(modal);
        },

        closeDetail() {
            const modal = document.getElementById('location-modal');
            if (modal && typeof hideModal === 'function') hideModal(modal);
        }
    };

    // ========== 初始化 ==========
    async function init() {
        // 等待DOM和核心脚本加载
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
            return;
        }

        // 等待localforage可用
        let tries = 0;
        while (typeof localforage === 'undefined' && tries < 20) {
            await new Promise(r => setTimeout(r, 100));
            tries++;
        }

        MultiWindow.init();
        await ChatExt.init();
        await Moments.init();

        // 暴露到全局
        window.Extensions = {
            Utils: ExtUtils,
            Store: ExtStore,
            MultiWindow,
            ChatExt,
            Moments,
            RedPacket,
            Transfer,
            MusicCard,
            Location
        };

        console.log('[Extensions] 传讯扩展功能已加载 ✓');
    }

    init();
})();
