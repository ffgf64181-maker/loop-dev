const TOKEN_STORAGE_KEY = "loop-dev:v2:token";

const authScreen = document.querySelector("#authScreen");
const loginForm = document.querySelector("#loginForm");
const signupForm = document.querySelector("#signupForm");
const showLoginButton = document.querySelector("#showLogin");
const showSignupButton = document.querySelector("#showSignup");
const authMessage = document.querySelector("#authMessage");
const logoutButton = document.querySelector("#logoutButton");
const welcomeText = document.querySelector("#welcomeText");

const composerForm = document.querySelector("#composerForm");
const titleInput = document.querySelector("#titleInput");
const stackInput = document.querySelector("#stackInput");
const captionInput = document.querySelector("#captionInput");
const videoInput = document.querySelector("#videoInput");
const selectedFileName = document.querySelector("#selectedFileName");
const composerMessage = document.querySelector("#composerMessage");

const postCount = document.querySelector("#postCount");
const creatorCount = document.querySelector("#creatorCount");
const commentCount = document.querySelector("#commentCount");
const emptyState = document.querySelector("#emptyState");
const feed = document.querySelector("#feed");
const postTemplate = document.querySelector("#postTemplate");

let session = null;
let posts = [];
let token = loadToken();

attachEvents();
bootstrap();

function attachEvents() {
  loginForm.addEventListener("submit", handleLogin);
  signupForm.addEventListener("submit", handleSignup);
  showLoginButton.addEventListener("click", () => switchAuthMode("login"));
  showSignupButton.addEventListener("click", () => switchAuthMode("signup"));
  logoutButton.addEventListener("click", handleLogout);
  composerForm.addEventListener("submit", handlePostCreate);
  videoInput.addEventListener("change", handleVideoSelection);
}

async function bootstrap() {
  composerMessage.textContent = "Connecting to the shared app...";

  if (token) {
    try {
      const data = await api("/api/session");
      session = data.user;
    } catch {
      clearToken();
    }
  }

  await refreshPosts();
  renderApp();
}

function renderApp() {
  const isLoggedIn = Boolean(session);
  authScreen.classList.toggle("is-hidden", isLoggedIn);
  welcomeText.textContent = isLoggedIn
    ? `Logged in as @${session.name} on the shared server`
    : "";

  composerForm.querySelectorAll("input, textarea, button").forEach((element) => {
    element.disabled = !isLoggedIn;
  });

  if (!isLoggedIn) {
    composerMessage.textContent = "Log in to post, like, and comment.";
  } else if (!composerMessage.textContent || composerMessage.textContent.includes("Connecting")) {
    composerMessage.textContent = "Everything now saves to the shared server.";
  }

  renderStats();
  renderFeed();
}

function renderStats() {
  postCount.textContent = String(posts.length);
  creatorCount.textContent = String(new Set(posts.map((post) => post.author.id)).size);
  commentCount.textContent = String(posts.reduce((total, post) => total + post.comments.length, 0));
}

function renderFeed() {
  feed.innerHTML = "";
  emptyState.classList.toggle("is-hidden", posts.length > 0);

  posts.forEach((post) => {
    const fragment = postTemplate.content.cloneNode(true);
    const video = fragment.querySelector("video");
    const stack = fragment.querySelector(".post-stack");
    const title = fragment.querySelector(".post-title");
    const meta = fragment.querySelector(".post-meta");
    const caption = fragment.querySelector(".post-caption");
    const deleteButton = fragment.querySelector(".delete-button");
    const likeButton = fragment.querySelector(".like-button");
    const likeCount = fragment.querySelector(".like-count");
    const commentCounter = fragment.querySelector(".comment-count");
    const commentForm = fragment.querySelector(".comment-form");
    const commentInput = fragment.querySelector(".comment-input");
    const commentsList = fragment.querySelector(".comments-list");

    video.src = post.videoSrc;
    stack.textContent = post.stack;
    title.textContent = post.title;
    meta.textContent = `@${post.author.name} - ${formatDate(post.createdAt)}`;
    caption.textContent = post.caption || "No caption added.";
    likeCount.textContent = String(post.likes.length);
    commentCounter.textContent = String(post.comments.length);
    likeButton.classList.toggle("is-liked", Boolean(post.likedByViewer));
    deleteButton.classList.toggle("is-hidden", !post.canDelete);

    likeButton.addEventListener("click", async () => {
      await toggleLike(post.id);
    });

    deleteButton.addEventListener("click", async () => {
      await deletePost(post.id, post.title);
    });

    commentForm.addEventListener("submit", async (event) => {
      await handleCommentSubmit(event, post.id);
    });

    if (!session) {
      commentInput.disabled = true;
      commentInput.placeholder = "Log in to comment";
      commentForm.querySelector("button").disabled = true;
      likeButton.disabled = true;
    }

    renderComments(commentsList, post.comments, post.id);
    feed.appendChild(fragment);
  });
}

function renderComments(container, comments, postId) {
  container.innerHTML = "";

  if (!comments.length) {
    const empty = document.createElement("p");
    empty.className = "comment-empty";
    empty.textContent = "No comments yet. Start the conversation.";
    container.appendChild(empty);
    return;
  }

  comments
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .forEach((comment) => {
      const row = document.createElement("article");
      row.className = "comment-item";

      const body = document.createElement("div");
      body.className = "comment-copy";

      const meta = document.createElement("p");
      meta.className = "comment-meta";
      meta.textContent = `@${comment.author.name} - ${formatDate(comment.createdAt)}`;

      const text = document.createElement("p");
      text.className = "comment-text";
      text.textContent = comment.text;

      body.append(meta, text);
      row.appendChild(body);

      if (comment.canDelete) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "comment-delete";
        remove.textContent = "Delete";
        remove.addEventListener("click", async () => {
          await deleteComment(postId, comment.id);
        });
        row.appendChild(remove);
      }

      container.appendChild(row);
    });
}

function switchAuthMode(mode) {
  const isLogin = mode === "login";
  showLoginButton.classList.toggle("is-active", isLogin);
  showSignupButton.classList.toggle("is-active", !isLogin);
  loginForm.classList.toggle("is-hidden", !isLogin);
  signupForm.classList.toggle("is-hidden", isLogin);
  authMessage.textContent = "";
}

function handleVideoSelection() {
  const file = videoInput.files?.[0];
  selectedFileName.textContent = file ? file.name : "MP4, WebM, or another browser-supported video file";
}

async function handleSignup(event) {
  event.preventDefault();
  const formData = new FormData(signupForm);

  try {
    const data = await api("/api/signup", {
      method: "POST",
      body: {
        name: String(formData.get("name") || "").trim(),
        email: String(formData.get("email") || "").trim(),
        password: String(formData.get("password") || "")
      }
    });

    token = data.token;
    saveToken(token);
    session = data.user;
    signupForm.reset();
    authMessage.textContent = "";
    composerMessage.textContent = "Account created. You are live on the shared server.";
    await refreshPosts();
    renderApp();
  } catch (error) {
    authMessage.textContent = error.message;
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const formData = new FormData(loginForm);

  try {
    const data = await api("/api/login", {
      method: "POST",
      body: {
        identifier: String(formData.get("identifier") || "").trim(),
        password: String(formData.get("password") || "")
      }
    });

    token = data.token;
    saveToken(token);
    session = data.user;
    loginForm.reset();
    authMessage.textContent = "";
    composerMessage.textContent = "Logged in. Likes and comments are now enabled.";
    await refreshPosts();
    renderApp();
  } catch (error) {
    authMessage.textContent = error.message;
  }
}

async function handleLogout() {
  try {
    if (token) {
      await api("/api/logout", { method: "POST" });
    }
  } catch {
    // Ignore logout errors and clear local session anyway.
  }

  session = null;
  token = null;
  clearToken();
  composerMessage.textContent = "Log in to post, like, and comment.";
  await refreshPosts();
  renderApp();
}

async function handlePostCreate(event) {
  event.preventDefault();

  if (!session) {
    composerMessage.textContent = "You need to log in first.";
    return;
  }

  const file = videoInput.files?.[0];
  if (!file || !file.type.startsWith("video/")) {
    composerMessage.textContent = "Choose a video file before posting.";
    return;
  }

  const title = titleInput.value.trim();
  const stack = stackInput.value.trim();
  const caption = captionInput.value.trim();

  if (!title || !stack) {
    composerMessage.textContent = "Add a title and stack.";
    return;
  }

  composerMessage.textContent = "Uploading video to the shared server...";

  try {
    await uploadPost({ file, title, stack, caption });

    composerForm.reset();
    selectedFileName.textContent = "MP4, WebM, or another browser-supported video file";
    composerMessage.textContent = "Video posted to the shared feed.";
    await refreshPosts();
    renderApp();
  } catch (error) {
    composerMessage.textContent = error.message;
  }
}

async function handleCommentSubmit(event, postId) {
  event.preventDefault();

  if (!session) {
    return;
  }

  const form = event.currentTarget;
  const input = form.querySelector(".comment-input");
  const text = input.value.trim();
  if (!text) {
    return;
  }

  try {
    await api(`/api/posts/${postId}/comments`, {
      method: "POST",
      body: { text }
    });

    form.reset();
    await refreshPosts();
    renderApp();
  } catch (error) {
    composerMessage.textContent = error.message;
  }
}

async function toggleLike(postId) {
  if (!session) {
    composerMessage.textContent = "Log in first to like posts.";
    return;
  }

  try {
    await api(`/api/posts/${postId}/like`, { method: "POST" });
    await refreshPosts();
    renderApp();
  } catch (error) {
    composerMessage.textContent = error.message;
  }
}

async function deletePost(postId, title) {
  if (!window.confirm(`Delete "${title}"?`)) {
    return;
  }

  try {
    await api(`/api/posts/${postId}`, { method: "DELETE" });
    await refreshPosts();
    renderApp();
  } catch (error) {
    composerMessage.textContent = error.message;
  }
}

async function deleteComment(postId, commentId) {
  try {
    await api(`/api/posts/${postId}/comments/${commentId}`, { method: "DELETE" });
    await refreshPosts();
    renderApp();
  } catch (error) {
    composerMessage.textContent = error.message;
  }
}

async function refreshPosts() {
  try {
    const data = await api("/api/posts", { allowAnonymous: true });
    posts = Array.isArray(data.posts) ? data.posts : [];
  } catch (error) {
    posts = [];
    composerMessage.textContent = `Could not reach the server: ${error.message}`;
  }
}

async function api(url, options = {}) {
  const headers = {};

  if (!options.rawBody) {
    headers["Content-Type"] = "application/json";
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  Object.assign(headers, options.headers || {});

  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.rawBody
      ? options.body
      : options.body
        ? JSON.stringify(options.body)
        : undefined
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Request failed.");
  }

  return data;
}

async function uploadPost({ file, title, stack, caption }) {
  return api("/api/posts", {
    method: "POST",
    rawBody: true,
    body: file,
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-Title": title,
      "X-Stack": stack,
      "X-Caption": caption,
      "X-Filename": file.name || "upload"
    }
  });
}

function loadToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

function saveToken(nextToken) {
  localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
}

function clearToken() {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(timestamp);
}
