const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const HOST = "0.0.0.0";
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const STATIC_FILES = {
  "/": "index.html",
  "/index.html": "index.html",
  "/script.js": "script.js",
  "/styles.css": "styles.css"
};
const TOKEN_HEADER = "authorization";

const demoUser = {
  id: "demo-user",
  name: "demo",
  email: "demo@loop.dev",
  password: "demo123"
};

ensureStore();

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || `${HOST}:${PORT}`}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }

    if (url.pathname.startsWith("/media/")) {
      serveMedia(response, url.pathname);
      return;
    }

    serveStatic(response, url.pathname);
  } catch (error) {
    console.error(error);
    sendJson(response, 500, { error: "Server error." });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Loop.dev running at http://${HOST}:${PORT}`);
});

async function handleApi(request, response, url) {
  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/signup") {
    const body = await readJsonBody(request, response);
    if (!body) {
      return;
    }

    const store = readStore();
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (!name || !email || !password) {
      sendJson(response, 400, { error: "Fill in every field." });
      return;
    }

    if (store.users.some((user) => user.email === email)) {
      sendJson(response, 409, { error: "That email already exists." });
      return;
    }

    if (store.users.some((user) => user.name.toLowerCase() === name.toLowerCase())) {
      sendJson(response, 409, { error: "That username is taken." });
      return;
    }

    const user = {
      id: crypto.randomUUID(),
      name,
      email,
      password
    };

    store.users.push(user);
    const token = createSession(store, user.id);
    writeStore(store);
    sendJson(response, 201, { token, user: publicUser(user) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/login") {
    const body = await readJsonBody(request, response);
    if (!body) {
      return;
    }

    const identifier = String(body.identifier || "").trim().toLowerCase();
    const password = String(body.password || "");
    const store = readStore();
    const user = store.users.find((candidate) => {
      const matchesIdentity =
        candidate.email.toLowerCase() === identifier ||
        candidate.name.toLowerCase() === identifier;
      return matchesIdentity && candidate.password === password;
    });

    if (!user) {
      sendJson(response, 401, { error: "No matching account found." });
      return;
    }

    const token = createSession(store, user.id);
    writeStore(store);
    sendJson(response, 200, { token, user: publicUser(user) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/session") {
    const store = readStore();
    const user = requireUser(request, response, store);
    if (!user) {
      return;
    }

    sendJson(response, 200, { user: publicUser(user) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/logout") {
    const store = readStore();
    const token = readToken(request);
    if (token && store.sessions[token]) {
      delete store.sessions[token];
      writeStore(store);
    }

    sendJson(response, 200, { ok: true });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/posts") {
    const store = readStore();
    const viewer = getUserFromRequest(request, store);
    sendJson(response, 200, { posts: store.posts.map((post) => serializePost(post, viewer)) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/posts") {
    const store = readStore();
    const user = requireUser(request, response, store);
    if (!user) {
      return;
    }

    const title = String(request.headers["x-title"] || "").trim();
    const stack = String(request.headers["x-stack"] || "").trim();
    const caption = String(request.headers["x-caption"] || "").trim();
    const fileName = String(request.headers["x-filename"] || "").trim();
    const contentType = String(request.headers["content-type"] || "").trim().toLowerCase();
    const extension = getExtension(fileName, contentType);
    const videoBuffer = await readBinaryBody(request, response, 250 * 1024 * 1024);
    if (!videoBuffer) {
      return;
    }

    if (!title || !stack || !contentType.startsWith("video/") || !extension) {
      sendJson(response, 400, { error: "Missing title, stack, or valid video file." });
      return;
    }

    const mediaFileName = `${crypto.randomUUID()}${extension}`;
    const mediaPath = path.join(UPLOADS_DIR, mediaFileName);
    fs.writeFileSync(mediaPath, videoBuffer);

    const post = {
      id: crypto.randomUUID(),
      title,
      stack,
      caption,
      videoSrc: `/media/${mediaFileName}`,
      createdAt: Date.now(),
      author: {
        id: user.id,
        name: user.name
      },
      likes: [],
      comments: []
    };

    store.posts.unshift(post);
    writeStore(store);
    sendJson(response, 201, { post: serializePost(post, user) });
    return;
  }

  if (request.method === "POST" && /^\/api\/posts\/[^/]+\/like$/.test(url.pathname)) {
    const store = readStore();
    const user = requireUser(request, response, store);
    if (!user) {
      return;
    }

    const postId = url.pathname.split("/")[3];
    const post = store.posts.find((entry) => entry.id === postId);
    if (!post) {
      sendJson(response, 404, { error: "Post not found." });
      return;
    }

    if (post.likes.includes(user.id)) {
      post.likes = post.likes.filter((id) => id !== user.id);
    } else {
      post.likes.push(user.id);
    }

    writeStore(store);
    sendJson(response, 200, { post: serializePost(post, user) });
    return;
  }

  if (request.method === "POST" && /^\/api\/posts\/[^/]+\/comments$/.test(url.pathname)) {
    const body = await readJsonBody(request, response);
    if (!body) {
      return;
    }

    const store = readStore();
    const user = requireUser(request, response, store);
    if (!user) {
      return;
    }

    const postId = url.pathname.split("/")[3];
    const post = store.posts.find((entry) => entry.id === postId);
    const text = String(body.text || "").trim();
    if (!post) {
      sendJson(response, 404, { error: "Post not found." });
      return;
    }

    if (!text) {
      sendJson(response, 400, { error: "Comment cannot be empty." });
      return;
    }

    post.comments.push({
      id: crypto.randomUUID(),
      text,
      createdAt: Date.now(),
      author: {
        id: user.id,
        name: user.name
      }
    });

    writeStore(store);
    sendJson(response, 201, { post: serializePost(post, user) });
    return;
  }

  if (request.method === "DELETE" && /^\/api\/posts\/[^/]+$/.test(url.pathname)) {
    const store = readStore();
    const user = requireUser(request, response, store);
    if (!user) {
      return;
    }

    const postId = url.pathname.split("/")[3];
    const postIndex = store.posts.findIndex((entry) => entry.id === postId);
    if (postIndex === -1) {
      sendJson(response, 404, { error: "Post not found." });
      return;
    }

    if (store.posts[postIndex].author.id !== user.id) {
      sendJson(response, 403, { error: "You can only delete your own post." });
      return;
    }

    deleteMediaFile(store.posts[postIndex].videoSrc);
    store.posts.splice(postIndex, 1);
    writeStore(store);
    sendJson(response, 200, { ok: true });
    return;
  }

  if (request.method === "DELETE" && /^\/api\/posts\/[^/]+\/comments\/[^/]+$/.test(url.pathname)) {
    const store = readStore();
    const user = requireUser(request, response, store);
    if (!user) {
      return;
    }

    const parts = url.pathname.split("/");
    const postId = parts[3];
    const commentId = parts[5];
    const post = store.posts.find((entry) => entry.id === postId);
    if (!post) {
      sendJson(response, 404, { error: "Post not found." });
      return;
    }

    const commentIndex = post.comments.findIndex((entry) => entry.id === commentId);
    if (commentIndex === -1) {
      sendJson(response, 404, { error: "Comment not found." });
      return;
    }

    if (post.comments[commentIndex].author.id !== user.id) {
      sendJson(response, 403, { error: "You can only delete your own comment." });
      return;
    }

    post.comments.splice(commentIndex, 1);
    writeStore(store);
    sendJson(response, 200, { post: serializePost(post, user) });
    return;
  }

  sendJson(response, 404, { error: "Not found." });
}

function serveStatic(response, pathname) {
  const fileName = STATIC_FILES[pathname];
  if (!fileName) {
    sendText(response, 404, "Not found.", "text/plain; charset=utf-8");
    return;
  }

  const filePath = path.join(__dirname, fileName);
  if (!fs.existsSync(filePath)) {
    sendText(response, 404, "Not found.", "text/plain; charset=utf-8");
    return;
  }

  const contentType = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8"
  }[path.extname(filePath)] || "application/octet-stream";

  response.writeHead(200, { "Content-Type": contentType });
  fs.createReadStream(filePath).pipe(response);
}

function serveMedia(response, pathname) {
  const fileName = path.basename(pathname);
  const filePath = path.join(UPLOADS_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    sendText(response, 404, "Not found.", "text/plain; charset=utf-8");
    return;
  }

  const contentType = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".ogg": "video/ogg",
    ".m4v": "video/x-m4v"
  }[path.extname(filePath).toLowerCase()] || "application/octet-stream";

  response.writeHead(200, { "Content-Type": contentType });
  fs.createReadStream(filePath).pipe(response);
}

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }

  if (!fs.existsSync(STORE_PATH)) {
    const initial = {
      users: [demoUser],
      sessions: {},
      posts: []
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2));
    return;
  }

  const store = readStore();
  if (!store.users.some((user) => user.id === demoUser.id)) {
    store.users.push(demoUser);
    writeStore(store);
  }
}

function readStore() {
  const raw = fs.readFileSync(STORE_PATH, "utf8");
  const parsed = JSON.parse(raw);
  return {
    users: Array.isArray(parsed.users) ? parsed.users : [demoUser],
    sessions: parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {},
    posts: Array.isArray(parsed.posts) ? parsed.posts : []
  };
}

function writeStore(store) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function createSession(store, userId) {
  const token = crypto.randomUUID();
  store.sessions[token] = userId;
  return token;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email
  };
}

function serializePost(post, viewer) {
  return {
    ...post,
    likes: Array.isArray(post.likes) ? post.likes : [],
    comments: Array.isArray(post.comments) ? post.comments : [],
    likedByViewer: Boolean(viewer && post.likes.includes(viewer.id)),
    canDelete: Boolean(viewer && post.author.id === viewer.id),
    comments: (post.comments || []).map((comment) => ({
      ...comment,
      canDelete: Boolean(viewer && comment.author.id === viewer.id)
    }))
  };
}

function readToken(request) {
  const header = request.headers[TOKEN_HEADER];
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }

  return header.slice("Bearer ".length);
}

function getUserFromRequest(request, store) {
  const token = readToken(request);
  if (!token) {
    return null;
  }

  const userId = store.sessions[token];
  if (!userId) {
    return null;
  }

  return store.users.find((user) => user.id === userId) || null;
}

function requireUser(request, response, store) {
  const user = getUserFromRequest(request, store);
  if (!user) {
    sendJson(response, 401, { error: "Log in first." });
    return null;
  }

  return user;
}

async function readJsonBody(request, response) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
    const size = chunks.reduce((total, current) => total + current.length, 0);
    if (size > 80 * 1024 * 1024) {
      sendJson(response, 413, { error: "Upload too large." });
      return null;
    }
  }

  if (!chunks.length) {
    return {};
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    sendJson(response, 400, { error: "Invalid JSON body." });
    return null;
  }
}

async function readBinaryBody(request, response, maxSize) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > maxSize) {
      sendJson(response, 413, { error: "Upload too large." });
      return null;
    }
  }

  if (!chunks.length) {
    sendJson(response, 400, { error: "No video file was uploaded." });
    return null;
  }

  return Buffer.concat(chunks);
}

function getExtension(fileName, contentType) {
  const fromName = path.extname(fileName || "").toLowerCase();
  if ([".mp4", ".webm", ".mov", ".ogg", ".m4v"].includes(fromName)) {
    return fromName;
  }

  return {
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "video/ogg": ".ogg",
    "video/x-m4v": ".m4v"
  }[contentType] || "";
}

function deleteMediaFile(videoSrc) {
  if (typeof videoSrc !== "string" || !videoSrc.startsWith("/media/")) {
    return;
  }

  const filePath = path.join(UPLOADS_DIR, path.basename(videoSrc));
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  response.end(body);
}

function sendText(response, statusCode, body, contentType) {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body)
  });
  response.end(body);
}
