const currentPage = window.location.pathname.split("/").pop();
if (
  window.location.protocol === "file:"
  && (currentPage === "officer.html" || currentPage === "officer-login.html")
) {
  window.location.replace(
    `http://127.0.0.1:5000/${currentPage}${window.location.search}${window.location.hash}`
  );
}

const API_URL = window.location.protocol === "file:" ? "http://127.0.0.1:5000" : "";
const STORAGE_KEY = "grainFlowFarmer";

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value ?? "";
}
function formatNotificationTimestamp(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}
function getSavedFarmer() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); }
  catch { return null; }
}
async function getDashboardFarmer() {
  const token = new URLSearchParams(window.location.search).get("token");
  if (!token) return getSavedFarmer();

  const response = await fetch(`${API_URL}/farmers/${encodeURIComponent(token)}`);
  if (!(response.headers.get("content-type") || "").includes("application/json")) {
    throw new Error("The server returned an invalid farmer record.");
  }
  const farmer = await response.json();
  if (!response.ok) throw new Error(farmer.error || `Server error (${response.status})`);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(farmer));
  return farmer;
}
function getApprovalMessage(approvalStatus, procurementStatus) {
  if (approvalStatus === "Rejected") {
    return "Your token was rejected by the officer. Please contact the procurement centre.";
  }
  if (approvalStatus === "Pending") {
    return "Your token is waiting for officer approval.";
  }
  if (procurementStatus === "Completed") {
    return "Your token was accepted and procurement is complete.";
  }
  if (procurementStatus === "In Progress") {
    return "Your token was accepted and procurement is in progress.";
  }
  return "Your token was accepted and is in the procurement queue.";
}

// Registration: save to the Flask/SQLite backend, then show the issued token.
const farmerForm = document.getElementById("farmerForm");
if (farmerForm) {
  farmerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = document.getElementById("message");
    const button = document.getElementById("registerBtn");
    const farmer = {
      name: document.getElementById("name").value.trim(),
      mobile: document.getElementById("mobile").value.trim(),
      village: document.getElementById("village").value.trim(),
      grain: document.getElementById("grain").value,
      quantity: document.getElementById("quantity").value,
      date: document.getElementById("date").value
    };
    if (!farmerForm.reportValidity()) return;
    message.textContent = "Submitting registration...";
    button.disabled = true;
    try {
      const response = await fetch(`${API_URL}/register`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(farmer)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
      window.location.href = "token.html";
    } catch (error) {
      message.textContent = `Registration failed: ${error.message}. Make sure the Flask server is running.`;
    } finally {
      button.disabled = false;
    }
  });
}

// Token page.
if (document.getElementById("tokenNumber")) {
  const farmer = getSavedFarmer();
  if (farmer) {
    setText("tokenNumber", farmer.token);
    setText("farmerName", farmer.name);
    setText("farmerMobile", farmer.mobile);
    setText("farmerVillage", farmer.village);
    setText("farmerGrain", farmer.grain);
    setText("farmerQuantity", farmer.quantity);
    setText("farmerDate", farmer.date);
    const approvalStatus = farmer.approval_status || "Pending";
    setText("tokenStatus", approvalStatus);
    document.getElementById("tokenStatus").className = `approval-${approvalStatus.toLowerCase()}`;
    setText("tokenStatusMessage", getApprovalMessage(approvalStatus, farmer.status || "Waiting"));
  } else {
    setText("tokenNumber", "No registration found");
  }
}

// Dashboard uses the actual queue returned by Flask, not hard-coded demo values.
if (document.getElementById("dashToken")) {
  (async () => {
    let farmer;
    try {
      farmer = await getDashboardFarmer();
    } catch (error) {
      setText("dashToken", "Could not load token");
      setText("notificationApprovalStatus", "Unavailable");
      setText("notificationsMessage", `Could not load farmer details: ${error.message}`);
      return;
    }
    if (!farmer) {
      setText("dashToken", "No registration found");
      setText("notificationApprovalStatus", "Unavailable");
      setText("notificationsMessage", "Register or open a farmer token on this device to view its notifications.");
      return;
    }
    setText("dashToken", farmer.token);
    setText("dashName", farmer.name);
    setText("dashGrain", farmer.grain);
    setText("dashQuantity", `${farmer.quantity} quintals`);
    setText("dashDate", farmer.date);
    const refreshQueue = async () => {
      try {
        const approvalResponse = await fetch(`${API_URL}/farmers/${encodeURIComponent(farmer.token)}/approval-status`);
        if (!approvalResponse.ok) throw new Error("Could not load token approval status");
        const approval = await approvalResponse.json();
        setText("dashStatus", approval.approval_status);
        setText("notificationApprovalStatus", approval.approval_status);
        document.getElementById("dashStatus").className = `approval-${approval.approval_status.toLowerCase()}`;
        setText("approvalMessage", getApprovalMessage(approval.approval_status, approval.procurement_status));
        setText("dashProcurementStatus", approval.procurement_status);
        if (approval.approval_status !== "Accepted") {
          setText("queuePosition", approval.approval_status === "Pending" ? "Pending approval" : "Not approved");
          setText("farmersAhead", "-");
          setText("waitingTime", "-");
          return;
        }
        if (approval.procurement_status === "Completed") {
          setText("queuePosition", "Completed");
          setText("farmersAhead", "-");
          setText("waitingTime", "-");
          return;
        }
        const response = await fetch(`${API_URL}/queue/${encodeURIComponent(farmer.date)}`);
        if (!response.ok) throw new Error("Could not load queue");
        const queue = await response.json();
        const current = queue.find(item => item.token === farmer.token);
        if (!current) throw new Error("Your token was not found in the queue");
        setText("queuePosition", current.position);
        setText("farmersAhead", current.farmersAhead);
        setText("waitingTime", `${current.waitingTime} min`);
      } catch (error) {
        setText("queuePosition", "Unavailable");
        setText("farmersAhead", "-");
        setText("waitingTime", "-");
        setText("dashStatus", error.message);
      }
    };
    let loadingNotifications = false;
    const refreshNotifications = async () => {
      if (loadingNotifications) return;
      loadingNotifications = true;
      const container = document.getElementById("farmerNotifications");
      try {
        const response = await fetch(`${API_URL}/farmers/${encodeURIComponent(farmer.token)}/notifications`);
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
          throw new Error("The server returned an invalid notifications response.");
        }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
        if (!Array.isArray(result)) throw new Error("The server returned an invalid notification list.");

        container.replaceChildren();
        if (!result.length) {
          setText("notificationsMessage", "No approval notifications yet.");
          return;
        }

        setText("notificationsMessage", `Showing ${result.length} notification${result.length === 1 ? "" : "s"}, newest first.`);
        for (const notification of result) {
          const card = document.createElement("article");
          card.className = "farmer-notification-card";

          const heading = document.createElement("div");
          heading.className = "farmer-notification-heading";
          const status = document.createElement("span");
          status.className = `farmer-notification-status farmer-notification-status-${notification.status.toLowerCase()}`;
          status.textContent = notification.status;
          const token = document.createElement("span");
          token.className = "farmer-notification-token";
          token.textContent = notification.farmer_token;
          heading.append(status, token);
          card.appendChild(heading);

          const message = document.createElement("p");
          message.className = "farmer-notification-title";
          message.textContent = notification.message;
          card.appendChild(message);

          if (notification.status === "Rejected") {
            const reason = document.createElement("p");
            reason.className = "farmer-notification-reason";
            const reasonLabel = document.createElement("strong");
            reasonLabel.textContent = "Rejection reason: ";
            const reasonText = document.createElement("span");
            reasonText.textContent = notification.reason;
            reason.append(reasonLabel, reasonText);
            card.appendChild(reason);
            const rejectedAt = document.createElement("p");
            rejectedAt.textContent = `Rejected on ${formatNotificationTimestamp(notification.timestamp)}`;
            card.appendChild(rejectedAt);
          } else {
            const acceptedAt = document.createElement("p");
            acceptedAt.textContent = `Approved on ${formatNotificationTimestamp(notification.timestamp)}`;
            card.appendChild(acceptedAt);

            const details = document.createElement("div");
            details.className = "farmer-notification-details";
            for (const [label, value] of [
              ["Grain type", notification.grain],
              ["Quantity", `${notification.quantity} quintals`],
              ["Preferred date", notification.date]
            ]) {
              const detail = document.createElement("div");
              const detailLabel = document.createElement("span");
              detailLabel.textContent = label;
              const detailValue = document.createElement("strong");
              detailValue.textContent = value;
              detail.append(detailLabel, detailValue);
              details.appendChild(detail);
            }
            card.appendChild(details);
          }
          container.appendChild(card);
        }
      } catch (error) {
        setText("notificationsMessage", `Could not load notifications: ${error.message}`);
      } finally {
        loadingNotifications = false;
      }
    };
    await Promise.all([refreshQueue(), refreshNotifications()]);
    window.setInterval(refreshQueue, 15000);
    window.setInterval(refreshNotifications, 10000);
  })();
}

const officerBookings = document.getElementById("officerBookings");
const officerLoginForm = document.getElementById("officerLoginForm");
if (officerLoginForm) {
  officerLoginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = document.getElementById("officerLoginMessage");
    const button = document.getElementById("officerLoginBtn");
    button.disabled = true;
    message.textContent = "Signing in...";
    try {
      const response = await fetch(`${API_URL}/officer/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: document.getElementById("officerUsername").value.trim(),
          password: document.getElementById("officerPassword").value
        })
      });
      if (!(response.headers.get("content-type") || "").includes("application/json")) {
        throw new Error("The Flask server returned a webpage instead of an API response. Stop the old server and restart this project's app.py.");
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
      window.location.href = "officer.html";
    } catch (error) {
      message.textContent = `Sign-in failed: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  });
}

if (officerBookings) {
  const officerMessage = document.getElementById("officerMessage");
  const officerStatusFilter = document.getElementById("officerStatusFilter");
  const officerSearch = document.getElementById("officerSearch");
  const officerQueueDate = document.getElementById("officerQueueDate");
  const officerQueue = document.getElementById("officerQueue");
  const officerDetailsDialog = document.getElementById("officerDetailsDialog");
  const officerRejectDialog = document.getElementById("officerRejectDialog");
  const officerRejectForm = document.getElementById("officerRejectForm");
  const officerRejectReason = document.getElementById("officerRejectReason");
  const officerRegistrationDialog = document.getElementById("officerRegistrationDialog");
  const officerRegistrationForm = document.getElementById("officerRegistrationForm");
  const officerRegistrationButton = document.getElementById("openOfficerRegistration");
  const officerCreatedFarmerLink = document.getElementById("officerCreatedFarmerLink");
  const refreshBookings = document.getElementById("refreshBookings");
  let bookings = [];
  let pendingRejection = null;
  let loadingBookings = false;

  function updateOfficerSummary() {
    setText("officerTotal", bookings.length);
    const totalQuantity = bookings.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    setText("officerQuantity", `${totalQuantity.toLocaleString("en-IN")} quintals`);
    setText("officerPending", bookings.filter(item => item.approval_status === "Pending").length);
    setText("officerAccepted", bookings.filter(item => item.approval_status === "Accepted").length);
    setText("officerRejected", bookings.filter(item => item.approval_status === "Rejected").length);
    setText("officerProgress", bookings.filter(item => item.status === "In Progress").length);
    setText("officerCompleted", bookings.filter(item => item.status === "Completed").length);
  }

  function showOfficerDetails(booking) {
    setText("detailsToken", booking.token);
    setText("detailsName", booking.name);
    setText("detailsMobile", booking.mobile);
    setText("detailsVillage", booking.village);
    setText("detailsGrain", booking.grain);
    setText("detailsQuantity", `${booking.quantity} quintals`);
    setText("detailsDate", booking.date);
    setText("detailsApprovalStatus", booking.approval_status);
    setText("detailsProcurementStatus", booking.status);
    officerDetailsDialog.showModal();
  }

  function showRejectReason(booking, button) {
    pendingRejection = { booking, button };
    officerRejectReason.value = "";
    officerRejectReason.setCustomValidity("");
    setText("rejectTokenNumber", booking.token);
    setText("officerRejectError", "");
    officerRejectDialog.showModal();
    officerRejectReason.focus();
  }

  function showOfficerRegistration() {
    officerRegistrationForm.reset();
    setText("officerRegistrationMessage", "");
    officerRegistrationDialog.showModal();
  }

  function addOfficerCell(row, value, className) {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = value || "-";
    row.appendChild(cell);
    return cell;
  }

  function getActiveQueue(date) {
    return bookings.filter(
      item => item.date === date
        && item.approval_status === "Accepted"
        && item.status !== "Completed"
    );
  }

  function renderOfficerQueue() {
    const previousDate = officerQueueDate.value;
    const dates = [...new Set(bookings.map(item => item.date))].sort();
    officerQueueDate.replaceChildren();
    if (!dates.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No procurement dates";
      officerQueueDate.appendChild(option);
    } else {
      for (const date of dates) {
        const option = document.createElement("option");
        option.value = date;
        option.textContent = date;
        officerQueueDate.appendChild(option);
      }
      officerQueueDate.value = dates.includes(previousDate) ? previousDate : dates[0];
    }

    const dateBookings = bookings.filter(item => item.date === officerQueueDate.value);
    const activeQueue = getActiveQueue(officerQueueDate.value);
    const current = activeQueue[0];
    setText("queueCurrentToken", current ? current.token : "None");
    setText("queueWaitingCount", activeQueue.filter(item => item.status === "Waiting").length);
    setText("queueEstimatedWait", `${Math.max(0, activeQueue.length - 1) * 5} min`);

    officerQueue.replaceChildren();
    if (!activeQueue.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "officer-empty";
      cell.textContent = dateBookings.length ? "No active tokens for this date." : "No bookings for this date.";
      row.appendChild(cell);
      officerQueue.appendChild(row);
      return;
    }

    activeQueue.forEach((booking, index) => {
      const row = document.createElement("tr");
      addOfficerCell(row, index + 1);
      addOfficerCell(row, booking.token, "officer-token");
      addOfficerCell(row, booking.name);
      const statusCell = document.createElement("td");
      const statusBadge = document.createElement("span");
      statusBadge.className = `officer-status officer-status-${booking.status.toLowerCase().replace(/\s+/g, "-")}`;
      statusBadge.textContent = booking.status;
      statusCell.appendChild(statusBadge);
      row.appendChild(statusCell);
      addOfficerCell(row, `${index * 5} min`);
      officerQueue.appendChild(row);
    });
  }

  function renderOfficerBookings() {
    officerBookings.replaceChildren();
    const selectedStatus = officerStatusFilter.value;
    const searchTerm = officerSearch.value.trim().toLocaleLowerCase();
    const visibleBookings = bookings.filter(item => {
      const matchesStatus = selectedStatus === "All"
        || item.approval_status === selectedStatus
        || (selectedStatus.startsWith("procurement:")
          && item.status === selectedStatus.slice("procurement:".length));
      const matchesSearch = !searchTerm
        || item.name.toLocaleLowerCase().includes(searchTerm)
        || item.token.toLocaleLowerCase().includes(searchTerm);
      return matchesStatus && matchesSearch;
    });

    if (!visibleBookings.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 8;
      cell.className = "officer-empty";
      cell.textContent = bookings.length ? "No records match these filters." : "No farmer bookings yet.";
      row.appendChild(cell);
      officerBookings.appendChild(row);
      return;
    }

    for (const booking of visibleBookings) {
      const row = document.createElement("tr");
      addOfficerCell(row, booking.token, "officer-token");

      const farmerCell = document.createElement("td");
      const farmerName = document.createElement("strong");
      farmerName.textContent = booking.name;
      const farmerMobile = document.createElement("span");
      farmerMobile.className = "officer-secondary";
      farmerMobile.textContent = booking.mobile;
      farmerCell.append(farmerName, farmerMobile);
      row.appendChild(farmerCell);

      const grainCell = document.createElement("td");
      const grainName = document.createElement("strong");
      grainName.textContent = booking.grain;
      const grainQuantity = document.createElement("span");
      grainQuantity.className = "officer-secondary";
      grainQuantity.textContent = `${booking.quantity} quintals`;
      grainCell.append(grainName, grainQuantity);
      row.appendChild(grainCell);

      addOfficerCell(row, booking.date);
      addOfficerCell(row, booking.village);

      const statusCell = document.createElement("td");
      const statusBadge = document.createElement("span");
      statusBadge.className = `officer-status officer-status-${booking.approval_status.toLowerCase()}`;
      statusBadge.textContent = booking.approval_status;
      statusCell.appendChild(statusBadge);
      row.appendChild(statusCell);

      const procurementCell = document.createElement("td");
      const procurementBadge = document.createElement("span");
      procurementBadge.className = `officer-status officer-status-${booking.status.toLowerCase().replace(/\s+/g, "-")}`;
      procurementBadge.textContent = booking.status;
      procurementCell.appendChild(procurementBadge);
      row.appendChild(procurementCell);

      const actionCell = document.createElement("td");
      let actions = [];
      let actionNote = "";
      if (booking.approval_status === "Pending") {
        actions = [
          { label: "Accept", approvalStatus: "Accepted", className: "officer-action-accept" },
          { label: "Reject", approvalStatus: "Rejected", className: "officer-action-reject" }
        ];
      } else if (booking.approval_status === "Accepted" && booking.status === "Waiting") {
        const queue = getActiveQueue(booking.date);
        if (queue[0] && queue[0].token === booking.token && !queue.some(item => item.status === "In Progress")) {
          actions = [
            { label: "Start procurement", status: "In Progress", className: "officer-action-progress" }
          ];
        } else {
          actionNote = "In queue";
        }
      } else if (booking.approval_status === "Accepted" && booking.status === "In Progress") {
        actions = [
          { label: "Mark completed", status: "Completed", className: "officer-action-complete" }
        ];
      }

      const detailsButton = document.createElement("button");
      detailsButton.type = "button";
      detailsButton.className = "officer-action officer-action-details";
      detailsButton.textContent = "View details";
      detailsButton.addEventListener("click", () => showOfficerDetails(booking));
      actionCell.appendChild(detailsButton);

      for (const action of actions) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `officer-action ${action.className}`;
        button.textContent = action.label;
        button.addEventListener("click", () => {
          if (action.approvalStatus) {
            if (action.approvalStatus === "Rejected") {
              showRejectReason(booking, button);
            } else {
              updateApprovalStatus(booking, action.approvalStatus, button);
            }
          } else {
            updateBookingStatus(booking, action.status, button);
          }
        });
        actionCell.appendChild(button);
      }
      if (actionNote) {
        const note = document.createElement("span");
        note.className = "officer-action-note";
        note.textContent = actionNote;
        actionCell.appendChild(note);
      }
      row.appendChild(actionCell);
      officerBookings.appendChild(row);
    }
  }

  async function updateApprovalStatus(booking, approvalStatus, button, reason = null, confirmed = false) {
    const decision = approvalStatus === "Accepted" ? "accept" : "reject";
    if (!confirmed && !window.confirm(`Are you sure you want to ${decision} token ${booking.token}?`)) return;

    button.disabled = true;
    officerMessage.textContent = `Updating approval for ${booking.token}...`;
    try {
      const response = await fetch(`${API_URL}/officer/tokens/${encodeURIComponent(booking.token)}/approval`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approval_status: approvalStatus, reason })
      });
      if (response.status === 401) {
        window.location.href = "officer-login.html";
        return;
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
      booking.approval_status = result.approval_status;
      officerMessage.textContent = `${booking.token} was ${approvalStatus === "Accepted" ? "accepted" : "rejected"}.`;
      updateOfficerSummary();
      renderOfficerQueue();
      renderOfficerBookings();
    } catch (error) {
      officerMessage.textContent = `Could not update ${booking.token}: ${error.message}`;
      button.disabled = false;
    }
  }

  async function updateBookingStatus(booking, status, button) {
    button.disabled = true;
    officerMessage.textContent = `Updating ${booking.token}...`;
    try {
      const response = await fetch(`${API_URL}/farmers/${encodeURIComponent(booking.token)}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      if (response.status === 401) {
        window.location.href = "officer-login.html";
        return;
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
      booking.status = result.status;
      officerMessage.textContent = `${booking.token} status updated to ${result.status}.`;
      updateOfficerSummary();
      renderOfficerQueue();
      renderOfficerBookings();
    } catch (error) {
      officerMessage.textContent = `Could not update ${booking.token}: ${error.message}`;
      button.disabled = false;
    }
  }

  async function loadOfficerBookings() {
    if (loadingBookings) return;
    loadingBookings = true;
    refreshBookings.disabled = true;
    try {
      const response = await fetch(`${API_URL}/api/officer/farmers`);
      if (response.status === 401) {
        window.location.href = "officer-login.html";
        return;
      }
      if (!(response.headers.get("content-type") || "").includes("application/json")) {
        throw new Error("The server returned a webpage instead of token data. Restart app.py and sign in again.");
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
      if (!Array.isArray(result)) throw new Error("The server returned an invalid token list.");
      bookings = result;
      updateOfficerSummary();
      renderOfficerQueue();
      renderOfficerBookings();
      officerMessage.textContent = `Loaded ${bookings.length} booking${bookings.length === 1 ? "" : "s"}. Auto-refreshing every 10 seconds.`;
    } catch (error) {
      officerMessage.textContent = `Could not load bookings: ${error.message}`;
    } finally {
      loadingBookings = false;
      refreshBookings.disabled = false;
    }
  }

  officerStatusFilter.addEventListener("change", renderOfficerBookings);
  officerSearch.addEventListener("input", renderOfficerBookings);
  officerQueueDate.addEventListener("change", renderOfficerQueue);
  refreshBookings.addEventListener("click", loadOfficerBookings);
  document.getElementById("closeOfficerDetails").addEventListener("click", () => officerDetailsDialog.close());
  officerRegistrationButton.addEventListener("click", showOfficerRegistration);
  document.getElementById("closeOfficerRegistration").addEventListener("click", () => officerRegistrationDialog.close());
  document.getElementById("cancelOfficerRegistration").addEventListener("click", () => officerRegistrationDialog.close());
  officerRegistrationForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!officerRegistrationForm.reportValidity()) return;

    const submitButton = document.getElementById("submitOfficerRegistration");
    const farmerDetails = {
      name: document.getElementById("officerFarmerName").value.trim(),
      mobile: document.getElementById("officerFarmerMobile").value.trim(),
      village: document.getElementById("officerFarmerVillage").value.trim(),
      grain: document.getElementById("officerFarmerGrain").value,
      quantity: document.getElementById("officerFarmerQuantity").value,
      date: document.getElementById("officerFarmerDate").value
    };
    submitButton.disabled = true;
    setText("officerRegistrationMessage", "Registering farmer...");
    try {
      const response = await fetch(`${API_URL}/officer/farmers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(farmerDetails)
      });
      if (response.status === 401) {
        window.location.href = "officer-login.html";
        return;
      }
      if (!(response.headers.get("content-type") || "").includes("application/json")) {
        throw new Error("The server returned a webpage instead of a registration response. Restart app.py and sign in again.");
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);

      bookings.push(result);
      bookings.sort((left, right) => left.date.localeCompare(right.date)
        || left.created_at.localeCompare(right.created_at));
      updateOfficerSummary();
      renderOfficerQueue();
      renderOfficerBookings();
      setText("officerMessage", `${result.token} was registered and is Pending.`);
      officerCreatedFarmerLink.href = `dashboard.html?token=${encodeURIComponent(result.token)}`;
      officerCreatedFarmerLink.textContent = `Open farmer dashboard for ${result.token}`;
      officerCreatedFarmerLink.hidden = false;
      officerRegistrationDialog.close();
      officerRegistrationForm.reset();
    } catch (error) {
      setText("officerRegistrationMessage", `Could not register farmer: ${error.message}`);
    } finally {
      submitButton.disabled = false;
    }
  });
  officerRejectReason.addEventListener("input", () => officerRejectReason.setCustomValidity(""));
  officerRejectForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!officerRejectForm.reportValidity() || !pendingRejection) return;
    const reason = officerRejectReason.value.trim();
    if (!reason) {
      officerRejectReason.setCustomValidity("Enter a rejection reason.");
      officerRejectReason.reportValidity();
      return;
    }
    const { booking, button } = pendingRejection;
    if (!window.confirm(`Are you sure you want to reject token ${booking.token}?`)) return;
    officerRejectDialog.close();
    pendingRejection = null;
    await updateApprovalStatus(booking, "Rejected", button, reason, true);
  });
  document.getElementById("closeOfficerRejectDialog").addEventListener("click", () => officerRejectDialog.close());
  document.getElementById("cancelOfficerReject").addEventListener("click", () => officerRejectDialog.close());
  officerRejectDialog.addEventListener("close", () => {
    pendingRejection = null;
    officerRejectForm.reset();
    officerRejectReason.setCustomValidity("");
  });
  loadOfficerBookings();
  window.setInterval(loadOfficerBookings, 10000);
}

const officerLogout = document.getElementById("officerLogout");
if (officerLogout) {
  officerLogout.addEventListener("click", async () => {
    officerLogout.disabled = true;
    try {
      const response = await fetch(`${API_URL}/officer/logout`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Server error (${response.status})`);
      window.location.href = "officer-login.html";
    } catch (error) {
      setText("officerMessage", `Sign-out failed: ${error.message}`);
      officerLogout.disabled = false;
    }
  });
}

const VOICE_LANGUAGES = {
  "en-IN": {
    prompt: "Say: My name is [name], mobile number [10 digits], village [village], grain [paddy/wheat/maize], quantity [number].",
    nameStart: /\bmy name is\b/i,
    nameStop: /\b(?:mobile|phone|village|grain|quantity)\b/i,
    mobileStart: /\b(?:mobile(?: number)?|phone(?: number)?)(?: is)?\b/i,
    mobileStop: /\b(?:village|grain|quantity)\b/i,
    villageStart: /\bvillage(?: name)?(?: is)?\b/i,
    villageStop: /\b(?:grain|quantity)\b/i,
    quantityStart: /\b(?:grain )?quantity(?: is)?\b/i,
    trailingCopula: /\s+(?:is|called)$/i,
    grains: [
      { value: "Paddy", pattern: /\b(?:paddy|rice)\b/i },
      { value: "Wheat", pattern: /\bwheat\b/i },
      { value: "Maize", pattern: /\b(?:maize|corn)\b/i },
      { value: "Other", pattern: /\bother\b/i }
    ],
    digitWords: ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"],
    numberWords: ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"]
  },
  "hi-IN": {
    prompt: "ऐसे बोलें: मेरा नाम [नाम], मोबाइल नंबर [10 अंक], गांव [गांव], अनाज [धान/गेहूं/मक्का], मात्रा [संख्या]।",
    nameStart: /मेरा नाम/,
    nameStop: /(?:मोबाइल|फोन|गांव|गाँव|ग्राम|अनाज|फसल|मात्रा)/,
    mobileStart: /(?:मोबाइल(?: नंबर| संख्या)?|फोन(?: नंबर)?)/,
    mobileStop: /(?:गांव|गाँव|ग्राम|अनाज|फसल|मात्रा)/,
    villageStart: /(?:गांव(?: का नाम)?|गाँव(?: का नाम)?|ग्राम(?: का नाम)?)/,
    villageStop: /(?:अनाज|फसल|मात्रा)/,
    quantityStart: /(?:मात्रा|क्विंटल)/,
    trailingCopula: /\s+(?:है|हैं)$/,
    grains: [
      { value: "Paddy", pattern: /धान/ },
      { value: "Wheat", pattern: /गेहूं|गेहूँ|गेंहू/ },
      { value: "Maize", pattern: /मक्का|मकई/ },
      { value: "Other", pattern: /अन्य/ }
    ],
    digitWords: ["शून्य", "एक", "दो", "तीन", "चार", "पांच", "छह", "सात", "आठ", "नौ"],
    numberWords: ["शून्य", "एक", "दो", "तीन", "चार", "पांच", "छह", "सात", "आठ", "नौ", "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह", "अठारह", "उन्नीस", "बीस"]
  },
  "te-IN": {
    prompt: "ఇలా చెప్పండి: నా పేరు [పేరు], మొబైల్ నంబర్ [10 అంకెలు], గ్రామం [గ్రామం], ధాన్యం [వరి/గోధుమ/మొక్కజొన్న], పరిమాణం [సంఖ్య].",
    nameStart: /నా పేరు/,
    nameStop: /(?:మొబైల్|ఫోన్|గ్రామం|గ్రామ|ఊరు|ధాన్యం|పంట|పరిమాణం)/,
    mobileStart: /(?:మొబైల్(?: నంబర్| సంఖ్య)?|ఫోన్(?: నంబర్)?)/,
    mobileStop: /(?:గ్రామం|గ్రామ|ఊరు|ధాన్యం|పంట|పరిమాణం)/,
    villageStart: /(?:గ్రామం|గ్రామ(?:ం పేరు)?|ఊరు)/,
    villageStop: /(?:ధాన్యం|పంట|పరిమాణం)/,
    quantityStart: /(?:పరిమాణం|క్వింటాళ్లు?)/,
    trailingCopula: /\s+(?:ఉంది|అని)$/,
    grains: [
      { value: "Paddy", pattern: /వరి|వడ్లు/ },
      { value: "Wheat", pattern: /గోధుమ/ },
      { value: "Maize", pattern: /మొక్కజొన్న|మక్కజొన్న/ },
      { value: "Other", pattern: /ఇతర/ }
    ],
    digitWords: ["సున్నా", "ఒకటి", "రెండు", "మూడు", "నాలుగు", "ఐదు", "ఆరు", "ఏడు", "ఎనిమిది", "తొమ్మిది"],
    numberWords: ["సున్నా", "ఒకటి", "రెండు", "మూడు", "నాలుగు", "ఐదు", "ఆరు", "ఏడు", "ఎనిమిది", "తొమ్మిది", "పది", "పదకొండు", "పన్నెండు", "పదమూడు", "పద్నాలుగు", "పదిహేను", "పదహారు", "పదిహేడు", "పద్దెనిమిది", "పంతొమ్మిది", "ఇరవై"]
  },
  "kn-IN": {
    prompt: "ಹೀಗೆ ಹೇಳಿ: ನನ್ನ ಹೆಸರು [ಹೆಸರು], ಮೊಬೈಲ್ ಸಂಖ್ಯೆ [10 ಅಂಕೆಗಳು], ಗ್ರಾಮ [ಗ್ರಾಮ], ಧಾನ್ಯ [ಭತ್ತ/ಗೋಧಿ/ಮೆಕ್ಕೆಜೋಳ], ಪ್ರಮಾಣ [ಸಂಖ್ಯೆ].",
    nameStart: /ನನ್ನ ಹೆಸರು/,
    nameStop: /(?:ಮೊಬೈಲ್|ಫೋನ್|ಗ್ರಾಮ|ಹಳ್ಳಿ|ಧಾನ್ಯ|ಬೆಳೆ|ಪ್ರಮಾಣ)/,
    mobileStart: /(?:ಮೊಬೈಲ್(?: ಸಂಖ್ಯೆ| ನಂಬರ್)?|ಫೋನ್(?: ಸಂಖ್ಯೆ)?)/,
    mobileStop: /(?:ಗ್ರಾಮ|ಹಳ್ಳಿ|ಧಾನ್ಯ|ಬೆಳೆ|ಪ್ರಮಾಣ)/,
    villageStart: /(?:ಗ್ರಾಮ(?:ದ ಹೆಸರು)?|ಹಳ್ಳಿ(?:ಯ ಹೆಸರು)?)/,
    villageStop: /(?:ಧಾನ್ಯ|ಬೆಳೆ|ಪ್ರಮಾಣ)/,
    quantityStart: /(?:ಪ್ರಮಾಣ|ಕ್ವಿಂಟಾಲ್)/,
    trailingCopula: /\s+(?:ಇದೆ|ಎಂದು)$/,
    grains: [
      { value: "Paddy", pattern: /ಭತ್ತ|ಅಕ್ಕಿ/ },
      { value: "Wheat", pattern: /ಗೋಧಿ/ },
      { value: "Maize", pattern: /ಮೆಕ್ಕೆಜೋಳ|ಜೋಳ/ },
      { value: "Other", pattern: /ಇತರೆ/ }
    ],
    digitWords: ["ಸೊನ್ನೆ", "ಒಂದು", "ಎರಡು", "ಮೂರು", "ನಾಲ್ಕು", "ಐದು", "ಆರು", "ಏಳು", "ಎಂಟು", "ಒಂಬತ್ತು"],
    numberWords: ["ಸೊನ್ನೆ", "ಒಂದು", "ಎರಡು", "ಮೂರು", "ನಾಲ್ಕು", "ಐದು", "ಆರು", "ಏಳು", "ಎಂಟು", "ಒಂಬತ್ತು", "ಹತ್ತು", "ಹನ್ನೊಂದು", "ಹನ್ನೆರಡು", "ಹದಿಮೂರು", "ಹದಿನಾಲ್ಕು", "ಹದಿನೈದು", "ಹದಿನಾರು", "ಹದಿನೇಳು", "ಹದಿನೆಂಟು", "ಹತ್ತೊಂಬತ್ತು", "ಇಪ್ಪತ್ತು"]
  },
  "ta-IN": {
    prompt: "இப்படிச் சொல்லுங்கள்: என் பெயர் [பெயர்], கைபேசி எண் [10 இலக்கங்கள்], கிராமம் [கிராமம்], தானியம் [நெல்/கோதுமை/மக்காச்சோளம்], அளவு [எண்].",
    nameStart: /(?:என் பெயர்|என்னுடைய பெயர்)/,
    nameStop: /(?:கைபேசி|மொபைல்|தொலைபேசி|கிராமம்|ஊர்|தானியம்|பயிர்|அளவு)/,
    mobileStart: /(?:கைபேசி(?: எண்)?|மொபைல்(?: எண்)?|தொலைபேசி(?: எண்)?)/,
    mobileStop: /(?:கிராமம்|ஊர்|தானியம்|பயிர்|அளவு)/,
    villageStart: /(?:கிராமம்|ஊர்)/,
    villageStop: /(?:தானியம்|பயிர்|அளவு)/,
    quantityStart: /(?:அளவு|குவிண்டால்)/,
    trailingCopula: /\s+(?:ஆகும்|என்று)$/,
    grains: [
      { value: "Paddy", pattern: /நெல்/ },
      { value: "Wheat", pattern: /கோதுமை/ },
      { value: "Maize", pattern: /மக்காச்சோளம்|சோளம்/ },
      { value: "Other", pattern: /மற்றவை/ }
    ],
    digitWords: ["பூஜ்ஜியம்", "ஒன்று", "இரண்டு", "மூன்று", "நான்கு", "ஐந்து", "ஆறு", "ஏழு", "எட்டு", "ஒன்பது"],
    numberWords: ["பூஜ்ஜியம்", "ஒன்று", "இரண்டு", "மூன்று", "நான்கு", "ஐந்து", "ஆறு", "ஏழு", "எட்டு", "ஒன்பது", "பத்து", "பதினொன்று", "பன்னிரண்டு", "பதின்மூன்று", "பதினான்கு", "பதினைந்து", "பதினாறு", "பதினேழு", "பதினெட்டு", "பத்தொன்பது", "இருபது"]
  }
};

const NATIVE_DIGITS = [
  "०१२३४५६७८९",
  "౦౧౨౩౪౫౬౭౮౯",
  "೦೧೨೩೪೫೬೭೮೯",
  "௦௧௨௩௪௫௬௭௮௯"
];
const DIGIT_VALUES = {};
const ENGLISH_NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
for (const digitSet of NATIVE_DIGITS) {
  for (let index = 0; index < digitSet.length; index += 1) {
    DIGIT_VALUES[digitSet[index]] = String(index);
  }
}

function extractVoiceValue(text, startPattern, stopPattern, trailingCopula) {
  const start = text.match(startPattern);
  if (!start) return "";
  const remainder = text.slice(start.index + start[0].length);
  const stop = remainder.match(stopPattern);
  return remainder.slice(0, stop ? stop.index : remainder.length)
    .replace(/^[\s,.:;]+|[\s,.:;]+$/gu, "")
    .replace(trailingCopula, "")
    .trim();
}

function normalizeVoiceDigits(value) {
  return Array.from(value, character => DIGIT_VALUES[character] || character).join("");
}

function parseVoiceNumber(value, words) {
  const digits = normalizeVoiceDigits(value).match(/\d+/);
  if (digits) return digits[0];
  const token = value.trim().toLocaleLowerCase().split(/\s+/)[0];
  let number = words.indexOf(token);
  if (number < 0) number = ENGLISH_NUMBER_WORDS.indexOf(token);
  return number < 0 ? "" : String(number);
}

function parseVoiceMobile(value, config) {
  const numeric = normalizeVoiceDigits(value).match(/\d/g);
  if (numeric && numeric.length) {
    const digits = numeric.join("");
    return digits.length === 10 ? digits : "";
  }
  const digitWords = new Map([
    ...config.digitWords.map((word, digit) => [word, String(digit)]),
    ...ENGLISH_NUMBER_WORDS.slice(0, 10).map((word, digit) => [word, String(digit)])
  ]);
  const tokens = value.toLocaleLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
  if (tokens.length !== 10 || tokens.some(token => !digitWords.has(token))) return "";
  return tokens.map(token => digitWords.get(token)).join("");
}

function fillVoiceRegistration(transcript, language) {
  const config = VOICE_LANGUAGES[language];
  const text = transcript.toLocaleLowerCase();
  const values = {
    name: extractVoiceValue(text, config.nameStart, config.nameStop, config.trailingCopula),
    mobile: parseVoiceMobile(
      extractVoiceValue(text, config.mobileStart, config.mobileStop, config.trailingCopula),
      config
    ),
    village: extractVoiceValue(text, config.villageStart, config.villageStop, config.trailingCopula),
    quantity: parseVoiceNumber(
      extractVoiceValue(text, config.quantityStart, /$^/, config.trailingCopula),
      config.numberWords
    )
  };
  const grain = config.grains.find(item => item.pattern.test(text));
  const fields = {
    name: "name",
    mobile: "mobile number",
    village: "village",
    quantity: "quantity"
  };
  const filled = [];
  for (const [field, value] of Object.entries(values)) {
    if (!value) continue;
    document.getElementById(field).value = value;
    filled.push(fields[field]);
  }
  if (grain) {
    document.getElementById("grain").value = grain.value;
    filled.push("grain type");
  }
  return filled;
}

// Voice form filling. Chrome/Edge speech recognition support is required.
const voiceBtn = document.getElementById("voiceBtn");
if (voiceBtn) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceMessage = document.getElementById("voiceMessage");
  const voiceLanguage = document.getElementById("voiceLanguage");
  if (!SpeechRecognition) {
    voiceBtn.disabled = true;
    voiceMessage.textContent = "Voice input is not supported in this browser. Please use Chrome or Edge.";
  } else {
    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    voiceMessage.textContent = VOICE_LANGUAGES[voiceLanguage.value].prompt;
    voiceLanguage.addEventListener("change", () => {
      voiceMessage.textContent = VOICE_LANGUAGES[voiceLanguage.value].prompt;
    });
    voiceBtn.addEventListener("click", () => {
      const language = voiceLanguage.value;
      recognition.lang = language;
      voiceBtn.disabled = true;
      voiceLanguage.disabled = true;
      voiceMessage.textContent = "Listening...";
      try {
        recognition.start();
      } catch (error) {
        voiceBtn.disabled = false;
        voiceLanguage.disabled = false;
        voiceMessage.textContent = `Could not start voice input: ${error.message}`;
      }
    });
    recognition.onresult = (event) => {
      const spoken = event.results[0][0].transcript;
      const filled = fillVoiceRegistration(spoken, recognition.lang);
      voiceMessage.textContent = filled.length
        ? `Recognized: ${spoken} Fields filled: ${filled.join(", ")}.`
        : `Recognized: ${spoken} No fields matched. Use the example above or enter details manually.`;
    };
    recognition.onerror = (event) => {
      voiceMessage.textContent = `Voice recognition error: ${event.error}. You can enter details manually.`;
    };
    recognition.onend = () => {
      voiceBtn.disabled = false;
      voiceLanguage.disabled = false;
      if (voiceMessage.textContent === "Listening...") {
        voiceMessage.textContent = "No speech detected. Please try again or type your details.";
      }
    };
  }
}
