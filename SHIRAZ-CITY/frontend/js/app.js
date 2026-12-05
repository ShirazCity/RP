
/* =========================================
   SHIRAZ CITY - PLAYER CENTER
   Dashboard & Support Tickets
========================================= */

document.addEventListener('DOMContentLoaded', () => {
  const $ = (selector) => document.querySelector(selector);

  const nav = $('#nav');
  const content = $('#content');
  const heading = $('#heading');
  const who = $('#who');
  const sidebarName = $('#sidebarPlayerName');
  const messageBox = $('#message');

  const API = '/api';

  let overviewData = null;
  let currentView = 'overview';
  let currentTicket = null;
  let busy = false;

  /* Helpers */

  const escapeHTML = (value) => {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    })[char]);
  };

  const number = (value) => {
    const result = Number(value);
    return Number.isFinite(result)
      ? result.toLocaleString('fa-IR')
      : '۰';
  };

  const formatDate = (value) => {
    if (!value) return 'نامشخص';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return 'نامشخص';

    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(date);
  };

  const showMessage = (text, type = 'success') => {
    if (!messageBox) return;

    messageBox.textContent = text;
    messageBox.classList.remove('hidden', 'error');

    if (type === 'error') {
      messageBox.classList.add('error');
    }

    window.setTimeout(() => {
      messageBox.classList.add('hidden');
    }, 5000);
  };

  const setLoading = (text = 'در حال دریافت اطلاعات...') => {
    content.innerHTML = `
      <div class="loading-state">
        <span class="loading-spinner"></span>
        <p>${escapeHTML(text)}</p>
      </div>
    `;
  };

  /* API */

  const request = async (path, options = {}) => {
    const response = await fetch(API + path, {
      credentials: 'same-origin',
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...(options.headers || {})
      }
    });

    let data = {};

    try {
      data = await response.json();
    } catch {
      data = {};
    }

    if (!response.ok) {
      const error = new Error(
        data.error ||
        data.message ||
        'خطا در ارتباط با سرور'
      );
      error.status = response.status;
      throw error;
    }

    return data;
  };

  const mutate = async (path, method, body) => {
    const csrf = await request('/csrf');

    return request(path, {
      method,
      headers: {
        'X-CSRF-Token': csrf.csrfToken
      },
      body: JSON.stringify(body || {})
    });
  };

  const getPlayer = (data) => {
    return data?.user || data?.player || data?.account || {};
  };

  const getAnnouncements = (data) => {
    if (Array.isArray(data?.announcements)) {
      return data.announcements;
    }

    if (Array.isArray(data?.latestAnnouncements)) {
      return data.latestAnnouncements;
    }

    return [];
  };

  /* Navigation */

  const navigationItems = [
    {
      id: 'overview',
      title: 'نمای کلی',
      icon: '⌂'
    },
    {
      id: 'tickets',
      title: 'تیکت‌های پشتیبانی',
      icon: '✉'
    },
    {
      id: 'announcements',
      title: 'اطلاعیه‌ها',
      icon: '▤'
    }
  ];

  const renderNavigation = () => {
    nav.innerHTML = navigationItems.map((item) => `
      <button
        type="button"
        data-view="${item.id}"
        class="${item.id === currentView ? 'active' : ''}"
      >
        <span class="nav-icon">${item.icon}</span>
        <span>${item.title}</span>
      </button>
    `).join('');
  };

  const setActiveNavigation = (view) => {
    currentView = view;

    nav.querySelectorAll('[data-view]').forEach((button) => {
      button.classList.toggle(
        'active',
        button.dataset.view === view
      );
    });
  };

  const changeView = async (view) => {
    const item = navigationItems.find((entry) => entry.id === view);

    if (!item) return;

    currentTicket = null;
    setActiveNavigation(view);
    heading.textContent = item.title;

    if (view === 'overview') {
      renderOverview();
      return;
    }

    if (view === 'tickets') {
      await renderTickets();
      return;
    }

    if (view === 'announcements') {
      renderAnnouncements();
    }
  };

  nav.addEventListener('click', (event) => {
    const button = event.target.closest('[data-view]');

    if (button) {
      changeView(button.dataset.view);
    }
  });

  /* Player information */

  const updatePlayerInformation = (data) => {
    const player = getPlayer(data);

    const displayName =
      player.display_name ||
      player.displayName ||
      player.username ||
      player.name ||
      'بازیکن';

    const username =
      player.username ||
      player.display_name ||
      player.displayName ||
      'بازیکن';

    if (sidebarName) {
      sidebarName.textContent = displayName;
    }

    if (who) {
      who.textContent = `${username} · مرکز کاربری شیراز سیتی`;
    }
  };

  /* Overview */

  const renderOverview = () => {
    if (!overviewData) {
      setLoading();
      return;
    }

    const tickets = overviewData.tickets || {};
    const messages = overviewData.messages || {};
    const announcements = getAnnouncements(overviewData);

    const latestAnnouncements = announcements.slice(0, 3);

    content.innerHTML = `
      <div class="grid">

        <div class="stat">
          <div class="stat-top">
            <small>تمام تیکت‌ها</small>
            <span class="stat-icon">✉</span>
          </div>
          <strong>${number(tickets.total)}</strong>
          <span class="stat-caption">مجموع درخواست‌های پشتیبانی</span>
        </div>

        <div class="stat">
          <div class="stat-top">
            <small>تیکت‌های باز</small>
            <span class="stat-icon">◷</span>
          </div>
          <strong>${number(tickets.open)}</strong>
          <span class="stat-caption">درخواست‌های در حال پیگیری</span>
        </div>

        <div class="stat">
          <div class="stat-top">
            <small>پیام‌های پشتیبانی</small>
            <span class="stat-icon">▤</span>
          </div>
          <strong>${number(messages.total)}</strong>
          <span class="stat-caption">مجموع پیام‌های ثبت‌شده</span>
        </div>

      </div>

      <section class="card">
        <div class="card-head">
          <div>
            <h2>آخرین اطلاعیه‌ها</h2>
            <small>اخبار و اطلاعیه‌های شیراز سیتی</small>
          </div>

          <button class="btn" type="button"
            data-open-view="announcements">
            مشاهده همه
          </button>
        </div>

        <div class="list">
          ${
            latestAnnouncements.length
              ? latestAnnouncements.map((announcement) => `
                <article class="item">
                  <strong>${escapeHTML(
                    announcement.title || 'اطلاعیه'
                  )}</strong>

                  <p>${escapeHTML(
                    announcement.body || ''
                  )}</p>

                  <div class="item-meta">
                    <span>${formatDate(
                      announcement.published_at ||
                      announcement.created_at
                    )}</span>
                    <span class="pill green">اطلاعیه</span>
                  </div>
                </article>
              `).join('')
              : '<div class="empty">اطلاعیه‌ای ثبت نشده است.</div>'
          }
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <div>
            <h2>دسترسی سریع</h2>
            <small>بخش‌های پرکاربرد پنل بازیکن</small>
          </div>
        </div>

        <div class="quick-actions">
          <button class="quick-action" type="button"
            data-open-view="tickets">
            <span class="quick-icon">✉</span>
            <span>
              <strong>تیکت‌های پشتیبانی</strong>
              <small>مشاهده و پیگیری درخواست‌ها</small>
            </span>
            <b>←</b>
          </button>

          <button class="quick-action" type="button"
            data-open-view="announcements">
            <span class="quick-icon">▤</span>
            <span>
              <strong>اطلاعیه‌ها</strong>
              <small>مشاهده اخبار و اطلاعیه‌ها</small>
            </span>
            <b>←</b>
          </button>
        </div>
      </section>
    `;

    bindViewButtons();
  };

  /* Ticket status */

  const ticketStatus = (status) => {
    const labels = {
      open: 'باز',
      in_progress: 'در حال بررسی',
      answered: 'پاسخ داده شده',
      closed: 'بسته شده'
    };

    return labels[status] || 'نامشخص';
  };

  const statusClass = (status) => {
    return status === 'closed' ? 'red' : 'green';
  };

  /* Ticket list */

  const renderTickets = async () => {
    currentTicket = null;
    setLoading('در حال دریافت تیکت‌های شما...');

    try {
      const data = await request('/player/tickets');

      const tickets = Array.isArray(data.tickets)
        ? data.tickets
        : [];

      content.innerHTML = `
        <section class="card">
          <div class="card-head">
            <div>
              <h2>تیکت‌های پشتیبانی</h2>
              <small>درخواست‌های ثبت‌شده توسط شما</small>
            </div>

            <button class="btn primary" type="button"
              id="newTicketButton">
              + ثبت تیکت جدید
            </button>
          </div>

          <div class="list">
            ${
              tickets.length
                ? tickets.map((ticket) => `
                  <article class="item ticket-item">
                    <div class="ticket-heading">
                      <strong>${escapeHTML(ticket.title)}</strong>

                      <span class="pill ${statusClass(ticket.status)}">
                        ${ticketStatus(ticket.status)}
                      </span>
                    </div>

                    <div class="item-meta">
                      <span>
                        کد پیگیری:
                        ${escapeHTML(ticket.public_id)}
                      </span>

                      <span>
                        ${formatDate(
                          ticket.updated_at || ticket.created_at
                        )}
                      </span>
                    </div>

                    <div class="ticket-actions">
                      <button class="btn"
                        type="button"
                        data-ticket-id="${escapeHTML(ticket.public_id)}">
                        مشاهده و پیگیری
                      </button>
                    </div>
                  </article>
                `).join('')
                : `
                  <div class="empty">
                    هنوز تیکتی ثبت نکرده‌اید.
                    <p>برای ارتباط با پشتیبانی، تیکت جدید ثبت کنید.</p>
                  </div>
                `
            }
          </div>
        </section>
      `;

      $('#newTicketButton')?.addEventListener('click', renderNewTicket);

      content.querySelectorAll('[data-ticket-id]').forEach((button) => {
        button.addEventListener('click', () => {
          openTicket(button.dataset.ticketId);
        });
      });

    } catch (error) {
      renderError(error.message, renderTickets);
    }
  };

  /* New ticket form */

  const renderNewTicket = () => {
    heading.textContent = 'ثبت تیکت جدید';

    content.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2>ایجاد درخواست پشتیبانی</h2>
            <small>مشخصات درخواست خود را وارد کنید</small>
          </div>

          <button class="btn" type="button" id="backTickets">
            بازگشت
          </button>
        </div>

        <form id="newTicketForm" class="ticket-form">

          <label class="field">
            <span>عنوان تیکت</span>
            <input
              type="text"
              name="title"
              minlength="4"
              maxlength="140"
              placeholder="موضوع درخواست خود را بنویسید"
              required
            >
          </label>

          <label class="field">
            <span>دسته‌بندی</span>
            <select name="category" required>
              <option value="عمومی">عمومی</option>
              <option value="فنی">مشکل فنی</option>
              <option value="حساب کاربری">حساب کاربری</option>
              <option value="گزارش تخلف">گزارش تخلف</option>
              <option value="پیشنهاد">پیشنهاد</option>
              <option value="سایر">سایر</option>
            </select>
          </label>

          <label class="field">
            <span>توضیحات درخواست</span>
            <textarea
              name="body"
              minlength="5"
              maxlength="5000"
              rows="7"
              placeholder="مشکل یا درخواست خود را کامل توضیح دهید..."
              required
            ></textarea>
          </label>

          <div class="ticket-form-footer">
            <button class="btn primary" type="submit">
              ثبت درخواست
            </button>
          </div>

        </form>
      </section>
    `;

    $('#backTickets')?.addEventListener('click', () => {
      heading.textContent = 'تیکت‌های پشتیبانی';
      renderTickets();
    });

    $('#newTicketForm')?.addEventListener('submit', submitNewTicket);
  };

  const submitNewTicket = async (event) => {
    event.preventDefault();

    if (busy) return;

    const form = event.currentTarget;
    const submitButton = form.querySelector('[type="submit"]');
    const formData = new FormData(form);

    const body = {
      title: String(formData.get('title') || '').trim(),
      category: String(formData.get('category') || '').trim(),
      body: String(formData.get('body') || '').trim()
    };

    if (
      body.title.length < 4 ||
      body.body.length < 5
    ) {
      showMessage('عنوان و توضیحات را کامل وارد کنید.', 'error');
      return;
    }

    busy = true;
    submitButton.disabled = true;
    submitButton.textContent = 'در حال ثبت...';

    try {
      const data = await mutate('/player/tickets', 'POST', body);

      showMessage('تیکت شما با موفقیت ثبت شد.');

      if (data.ticket?.public_id) {
        await openTicket(data.ticket.public_id);
      } else {
        await renderTickets();
      }

    } catch (error) {
      showMessage(error.message, 'error');
      submitButton.disabled = false;
      submitButton.textContent = 'ثبت درخواست';
    } finally {
      busy = false;
    }
  };

  /* Ticket details */

  const openTicket = async (publicId) => {
    if (!publicId) return;

    setLoading('در حال دریافت جزئیات تیکت...');

    try {
      const data = await request(
        '/player/tickets/' + encodeURIComponent(publicId)
      );

      currentTicket = data.ticket;

      renderTicketDetails(data.ticket, data.messages || []);

    } catch (error) {
      renderError(error.message, renderTickets);
    }
  };

  const renderTicketDetails = (ticket, messages) => {
    heading.textContent = 'جزئیات تیکت';

    const closed = ticket.status === 'closed';

    content.innerHTML = `
      <section class="card ticket-detail-card">

        <div class="card-head">
          <div>
            <h2>${escapeHTML(ticket.title)}</h2>
            <small>
              کد پیگیری:
              ${escapeHTML(ticket.public_id)}
            </small>
          </div>

          <span class="pill ${statusClass(ticket.status)}">
            ${ticketStatus(ticket.status)}
          </span>
        </div>

        <div class="ticket-information">
          <div>
            <small>دسته‌بندی</small>
            <strong>${escapeHTML(ticket.category || 'عمومی')}</strong>
          </div>

          <div>
            <small>تاریخ ثبت</small>
            <strong>${formatDate(ticket.created_at)}</strong>
          </div>

          <div>
            <small>آخرین تغییر</small>
            <strong>${formatDate(ticket.updated_at)}</strong>
          </div>
        </div>

        <div class="ticket-conversation">
          <div class="conversation-heading">
            <h3>گفت‌وگو با پشتیبانی</h3>
            <small>${number(messages.length)} پیام</small>
          </div>

          ${
            messages.length
              ? messages.map((message) => `
                <article class="chat-message ${
                  message.mine ? 'mine' : 'support'
                }">
                  <div class="chat-message-head">
                    <strong>${escapeHTML(message.display_name || 'کاربر')}</strong>
                    <small>${formatDate(message.created_at)}</small>
                  </div>

                  <p>${escapeHTML(message.body)}</p>
                </article>
              `).join('')
              : '<div class="empty">هنوز پیامی در این تیکت وجود ندارد.</div>'
          }
        </div>

        ${
          closed
            ? `
              <div class="ticket-closed-message">
                این تیکت بسته شده است و امکان ارسال پیام جدید وجود ندارد.
              </div>
            `
            : `
              <form id="ticketReplyForm" class="ticket-reply-form">
                <label class="field">
                  <span>پیام جدید</span>
                  <textarea
                    name="body"
                    rows="4"
                    maxlength="5000"
                    placeholder="پیام خود را برای پشتیبانی بنویسید..."
                    required
                  ></textarea>
                </label>

                <div class="ticket-form-footer">
                  <button class="btn primary" type="submit">
                    ارسال پیام
                  </button>
                </div>
              </form>
            `
        }

        <div class="ticket-bottom-actions">
          <button class="btn" type="button" id="backTicketList">
            بازگشت به تیکت‌ها
          </button>
        </div>

      </section>
    `;

    $('#backTicketList')?.addEventListener('click', () => {
      heading.textContent = 'تیکت‌های پشتیبانی';
      renderTickets();
    });

    $('#ticketReplyForm')?.addEventListener('submit', submitTicketReply);

    const conversation = $('.ticket-conversation');

    if (conversation) {
      conversation.scrollTop = conversation.scrollHeight;
    }
  };

  /* Send ticket message */

  const submitTicketReply = async (event) => {
    event.preventDefault();

    if (busy || !currentTicket) return;

    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    const body = String(new FormData(form).get('body') || '').trim();

    if (!body) {
      showMessage('متن پیام را وارد کنید.', 'error');
      return;
    }

    busy = true;
    button.disabled = true;
    button.textContent = 'در حال ارسال...';

    try {
      await mutate(
        '/player/tickets/' +
        encodeURIComponent(currentTicket.public_id) +
        '/messages',
        'POST',
        { body }
      );

      showMessage('پیام شما ارسال شد.');

      await openTicket(currentTicket.public_id);

    } catch (error) {
      showMessage(error.message, 'error');
      button.disabled = false;
      button.textContent = 'ارسال پیام';
    } finally {
      busy = false;
    }
  };

  /* Announcements */

  const renderAnnouncements = () => {
    const announcements = getAnnouncements(overviewData || {});

    content.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2>اطلاعیه‌های شیراز سیتی</h2>
            <small>آخرین اخبار منتشرشده برای بازیکنان</small>
          </div>
        </div>

        <div class="list">
          ${
            announcements.length
              ? announcements.map((announcement) => `
                <article class="item">
                  <strong>${escapeHTML(announcement.title)}</strong>

                  <p>${escapeHTML(announcement.body || '')}</p>

                  <div class="item-meta">
                    <span>${formatDate(
                      announcement.published_at ||
                      announcement.created_at
                    )}</span>
                    <span class="pill green">منتشرشده</span>
                  </div>
                </article>
              `).join('')
              : '<div class="empty">اطلاعیه‌ای برای نمایش وجود ندارد.</div>'
          }
        </div>
      </section>
    `;
  };

  /* General buttons */

  const bindViewButtons = () => {
    content.querySelectorAll('[data-open-view]').forEach((button) => {
      button.addEventListener('click', () => {
        changeView(button.dataset.openView);
      });
    });
  };

  const renderError = (message, retry) => {
    content.innerHTML = `
      <div class="card">
        <div class="empty">
          ${escapeHTML(message)}
        </div>

        <div class="row" style="justify-content:center;margin-top:12px">
          <button class="btn" id="retryButton" type="button">
            تلاش دوباره
          </button>
        </div>
      </div>
    `;

    $('#retryButton')?.addEventListener('click', retry);
  };

  /* Ticket shortcut */

  const ticketShortcut = $('#ticketShortcut');

  if (ticketShortcut) {
    ticketShortcut.addEventListener('click', () => {
      changeView('tickets');
    });
  }

  /* Logout */

  const logoutButton = $('#logout');

  if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
      const confirmed = window.confirm(
        'آیا برای خروج از حساب کاربری مطمئن هستید؟'
      );

      if (!confirmed) return;

      logoutButton.disabled = true;

      try {
        await mutate('/auth/logout', 'POST', {});
        window.location.href = '/';

      } catch (error) {
        showMessage(error.message, 'error');
        logoutButton.disabled = false;
      }
    });
  }

  /* Initial load */

  const initialize = async () => {
    renderNavigation();
    setLoading('در حال دریافت اطلاعات داشبورد...');

    try {
      overviewData = await request('/player/overview');

      updatePlayerInformation(overviewData);
      renderOverview();

    } catch (error) {
      if (error.status === 401) {
        window.location.replace('/pages/login.html');
        return;
      }
      renderError(
        'دریافت اطلاعات داشبورد با مشکل مواجه شد: ' + error.message,
        initialize
      );
    }
  };

  initialize();
});
