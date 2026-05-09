let users = [];
let problems = [];
let userPoints = {};

let currentUser = null;
let currentLat = "";
let currentLng = "";

let map = null;
let markerLayer = null;
let selectedMarker = null;
let mapVisible = false;
let leafletLoaded = false;

let imageDB = null;
const MAX_RENDERED_PROBLEMS = 15;

try {
    users = JSON.parse(localStorage.getItem("users")) || [];
} catch {
    users = [];
}

try {
    problems = JSON.parse(localStorage.getItem("problems")) || [];
} catch {
    problems = [];
}

try {
    userPoints = JSON.parse(localStorage.getItem("userPoints")) || {};
} catch {
    userPoints = {};
}

problems = problems.map(problem => ({
    ...problem,
    id: String(problem.id),
    imageHash: problem.imageHash || "",
    hasImage: Boolean(problem.hasImage || problem.image),
    imageName: problem.imageName || "problem-image.jpg",
    adminNote: problem.adminNote || "",
    status: problem.status || "Gözləmədə",
    pointsAwarded: Boolean(problem.pointsAwarded)
}));

window.onload = async function () {
    await openImageDB();
    ensureDefaultAdmin();
    setupAuthEvents();
    await migrateInlineImagesToIndexedDB();
    migrateSolvedPoints();
    restoreSession();
};

function openImageDB() {
    return new Promise(resolve => {
        const request = indexedDB.open("SmartProblemMapImages", 2);

        request.onupgradeneeded = function (event) {
            const db = event.target.result;
            if (!db.objectStoreNames.contains("images")) {
                db.createObjectStore("images");
            }
        };

        request.onsuccess = function (event) {
            imageDB = event.target.result;
            resolve();
        };

        request.onerror = function () {
            resolve();
        };
    });
}

function storeImage(id, imageBlob) {
    return new Promise(resolve => {
        if (!imageDB || !imageBlob) return resolve(false);

        const tx = imageDB.transaction("images", "readwrite");
        tx.objectStore("images").put(imageBlob, id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
    });
}

function getImage(id) {
    return new Promise(resolve => {
        if (!imageDB) return resolve(null);

        const tx = imageDB.transaction("images", "readonly");
        const request = tx.objectStore("images").get(id);

        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
    });
}

function deleteStoredImage(id) {
    return new Promise(resolve => {
        if (!imageDB) return resolve(false);

        const tx = imageDB.transaction("images", "readwrite");
        tx.objectStore("images").delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
    });
}

async function migrateInlineImagesToIndexedDB() {
    let changed = false;

    for (const problem of problems) {
        if (problem.image) {
            await storeImage(problem.id, problem.image);
            problem.hasImage = true;
            problem.imageName = problem.imageName || "problem-image.jpg";
            delete problem.image;
            changed = true;
        }
    }

    if (changed) saveProblems();
}

async function clearOnlyImages() {
    if (!currentUser || currentUser.role !== "admin") {
        alert("Bu əməliyyat yalnız admin üçündür.");
        return;
    }

    const ok = confirm("Yalnız şəkilləri silmək istəyirsən? Problemlər, statuslar və xallar qalacaq.");
    if (!ok) return;

    problems = problems.map(problem => {
        const updatedProblem = {
            ...problem,
            hasImage: false,
            imageName: "",
            imageHash: ""
        };

        delete updatedProblem.image;

        return updatedProblem;
    });

    saveProblems();

    if (imageDB) {
        await new Promise(resolve => {
            const tx = imageDB.transaction("images", "readwrite");
            tx.objectStore("images").clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    }

    renderProblems();

    alert("Şəkillər silindi. Problemlər, statuslar və xallar qaldı.");
}

function ensureDefaultAdmin() {
    const hasAdmin = users.some(user => user.role === "admin");

    if (!hasAdmin) {
        users.push({
            id: generateId(),
            fullName: "Demo Admin",
            username: "admin",
            password: "1234",
            role: "admin"
        });
        saveUsers();
    }
}

function setupAuthEvents() {
    const registerRole = document.getElementById("registerRole");
    if (registerRole) {
        registerRole.addEventListener("change", function () {
            const isAdmin = registerRole.value === "admin";
            document.getElementById("adminCodeLabel").style.display = isAdmin ? "block" : "none";
            document.getElementById("adminRegisterCode").style.display = isAdmin ? "block" : "none";
        });
    }
}

function showAuthForm(type) {
    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");
    const loginTab = document.getElementById("loginTab");
    const registerTab = document.getElementById("registerTab");

    if (type === "login") {
        loginForm.style.display = "block";
        registerForm.style.display = "none";
        loginTab.classList.add("active");
        registerTab.classList.remove("active");
    } else {
        loginForm.style.display = "none";
        registerForm.style.display = "block";
        loginTab.classList.remove("active");
        registerTab.classList.add("active");
    }
}

function register() {
    const fullName = document.getElementById("registerFullName").value.trim();
    const username = document.getElementById("registerUsername").value.trim().toLowerCase();
    const password = document.getElementById("registerPassword").value;
    const role = document.getElementById("registerRole").value;
    const adminCode = document.getElementById("adminRegisterCode").value;

    if (!fullName || !username || !password) {
        alert("Ad, istifadəçi adı və şifrə boş ola bilməz.");
        return;
    }

    if (password.length < 4) {
        alert("Şifrə ən azı 4 simvol olmalıdır.");
        return;
    }

    const exists = users.some(user => user.username === username);
    if (exists) {
        alert("Bu istifadəçi adı artıq mövcuddur.");
        return;
    }

    if (role === "admin" && adminCode !== "1234") {
        alert("Admin qeydiyyat kodu səhvdir.");
        return;
    }

    users.push({
        id: generateId(),
        fullName,
        username,
        password,
        role
    });

    saveUsers();

    alert("Qeydiyyat tamamlandı. İndi giriş edə bilərsən.");
    showAuthForm("login");
    document.getElementById("loginUsername").value = username;
    document.getElementById("loginPassword").value = "";
}

function login() {
    const username = document.getElementById("loginUsername").value.trim().toLowerCase();
    const password = document.getElementById("loginPassword").value;

    const user = users.find(u => u.username === username && u.password === password);

    if (!user) {
        alert("İstifadəçi adı və ya şifrə səhvdir.");
        return;
    }

    currentUser = user;
    localStorage.setItem("currentUser", JSON.stringify(currentUser));
    openApp();
}

function logout() {
    currentUser = null;
    localStorage.removeItem("currentUser");

    document.getElementById("appScreen").style.display = "none";
    document.getElementById("authScreen").style.display = "flex";

    destroyMap();
}

function restoreSession() {
    try {
        currentUser = JSON.parse(localStorage.getItem("currentUser"));
    } catch {
        currentUser = null;
    }

    if (currentUser) openApp();
}

function openApp() {
    document.getElementById("authScreen").style.display = "none";
    document.getElementById("appScreen").style.display = "block";

    const roleText = currentUser.role === "admin" ? "Admin" : "Vətəndaş";
    document.getElementById("activeUserInfo").innerText =
        `${roleText}: ${currentUser.fullName} (@${currentUser.username})`;

    const citizenForm = document.getElementById("citizenForm");
    const exportBtn = document.getElementById("exportBtn");
    const rewardCard = document.getElementById("rewardCard");
    const totalPointsBox = document.getElementById("totalPointsBox");
    const clearImagesBtn = document.getElementById("clearImagesBtn");
    const statsSection = document.querySelector(".stats");

    if (currentUser.role === "admin") {
        citizenForm.style.display = "none";
        exportBtn.style.display = "inline-block";
        clearImagesBtn.style.display = "inline-block";
        rewardCard.style.display = "none";
        totalPointsBox.style.display = "none";
        statsSection.classList.add("admin-mode");
    } else {
        citizenForm.style.display = "block";
        exportBtn.style.display = "none";
        clearImagesBtn.style.display = "none";
        rewardCard.style.display = "block";
        totalPointsBox.style.display = "block";
        statsSection.classList.remove("admin-mode");
    }

    renderProblems();
}

function saveUsers() {
    localStorage.setItem("users", JSON.stringify(users));
}

function saveUserPoints() {
    localStorage.setItem("userPoints", JSON.stringify(userPoints));
}

function awardProblemPoints(problem) {
    if (!problem || problem.pointsAwarded) return;

    if (!userPoints[problem.username]) {
        userPoints[problem.username] = 0;
    }

    userPoints[problem.username] += problem.reward;
    problem.pointsAwarded = true;

    saveUserPoints();
}

function migrateSolvedPoints() {
    let changed = false;

    problems.forEach(problem => {
        if (problem.status === "Həll edildi" && !problem.pointsAwarded) {
            awardProblemPoints(problem);
            changed = true;
        }
    });

    if (changed) {
        saveProblems();
    }
}

function saveProblems() {
    const lightProblems = problems.map(problem => {
        const copy = { ...problem };
        delete copy.image;
        return copy;
    });

    try {
        localStorage.setItem("problems", JSON.stringify(lightProblems));
        return true;
    } catch {
        return false;
    }
}

function loadLeafletIfNeeded() {
    return new Promise(resolve => {
        if (leafletLoaded || window.L) {
            leafletLoaded = true;
            resolve();
            return;
        }

        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "https://unpkg.com/leaflet/dist/leaflet.css";
        document.head.appendChild(css);

        const script = document.createElement("script");
        script.src = "https://unpkg.com/leaflet/dist/leaflet.js";
        script.onload = function () {
            leafletLoaded = true;
            resolve();
        };
        document.body.appendChild(script);
    });
}

async function toggleMap() {
    const wrap = document.getElementById("mapWrap");
    const btn = document.querySelector(".map-toggle-btn");

    if (mapVisible) {
        wrap.style.display = "none";
        mapVisible = false;
        if (btn) btn.innerText = "Xəritəni aç";
        destroyMap();
        return;
    }

    await showMap(true);
}

async function openMapFromForm() {
    await showMap(true);
}

async function showMap(scrollToMap = false) {
    const wrap = document.getElementById("mapWrap");
    const btn = document.querySelector(".map-toggle-btn");

    wrap.style.display = "block";
    mapVisible = true;
    if (btn) btn.innerText = "Xəritəni bağla";

    await loadLeafletIfNeeded();

    if (!map) initMap();

    setTimeout(() => {
        if (map) {
            map.invalidateSize();
            updateMapMarkers(getFilteredProblems().slice(0, MAX_RENDERED_PROBLEMS));
        }

        if (scrollToMap) {
            const mapCard = document.getElementById("mapCard");
            if (mapCard) {
                mapCard.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        }
    }, 250);
}

function destroyMap() {
    if (map) {
        map.remove();
        map = null;
        markerLayer = null;
        selectedMarker = null;
    }

    mapVisible = false;

    const wrap = document.getElementById("mapWrap");
    if (wrap) wrap.style.display = "none";
}

function initMap() {
    if (!window.L) return;

    map = L.map("map", {
        preferCanvas: true,
        zoomControl: true
    }).setView([40.4093, 49.8671], 11);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap"
    }).addTo(map);

    markerLayer = L.layerGroup().addTo(map);

    map.on("click", function (e) {
        if (!currentUser || currentUser.role !== "citizen") {
            alert("Yer seçmək yalnız vətəndaş üçün mümkündür.");
            return;
        }

        currentLat = e.latlng.lat.toFixed(6);
        currentLng = e.latlng.lng.toFixed(6);

        document.getElementById("gpsInfo").innerText =
            `Xəritədən seçilən yer: ${currentLat}, ${currentLng}`;

        if (selectedMarker) map.removeLayer(selectedMarker);

        selectedMarker = L.marker([currentLat, currentLng]).addTo(map);
        selectedMarker.bindPopup("Yeni problem üçün seçilmiş yer").openPopup();
    });
}

function getUserLocation() {
    const gpsInfo = document.getElementById("gpsInfo");

    if (!navigator.geolocation) {
        gpsInfo.innerText = "Bu brauzer GPS funksiyasını dəstəkləmir.";
        return;
    }

    gpsInfo.innerText = "Mövqe götürülür...";

    navigator.geolocation.getCurrentPosition(
        function (position) {
            currentLat = position.coords.latitude.toFixed(6);
            currentLng = position.coords.longitude.toFixed(6);

            gpsInfo.innerText = `GPS: ${currentLat}, ${currentLng}`;
        },
        function () {
            gpsInfo.innerText = "GPS icazəsi verilmədi. Xəritədə əl ilə yer seçə bilərsən.";
        }
    );
}

function clearSelectedLocation() {
    currentLat = "";
    currentLng = "";

    const gpsInfo = document.getElementById("gpsInfo");
    if (gpsInfo) {
        gpsInfo.innerText = "Yer seçilməyib. GPS götür və ya xəritədə nöqtə seç.";
    }

    if (selectedMarker && map) {
        map.removeLayer(selectedMarker);
        selectedMarker = null;
    }
}

function addProblem() {
    if (!currentUser || currentUser.role !== "citizen") {
        alert("Problem yalnız vətəndaş hesabı ilə göndərilə bilər.");
        return;
    }

    const type = document.getElementById("problemType").value;
    const description = document.getElementById("description").value.trim();
    const location = document.getElementById("location").value.trim();
    const imageInput = document.getElementById("problemImage");
    const imageFile = imageInput.files[0];

    if (description === "" || location === "") {
        alert("Açıqlama və ünvan boş ola bilməz.");
        return;
    }

    if (!imageFile) {
        alert("Şəkil əlavə etmək məcburidir. Problemsiz/şəkilsiz müraciət qəbul edilmir.");
        return;
    }

    const reward = getReward(type);
    const priority = getPriority(type);

    if (imageFile) {
        createImageHashFromFile(imageFile, async function (imageHash) {
            const duplicate = checkDuplicateProblem(type, location, currentLat, currentLng, imageHash);

            if (duplicate) {
                alert("Bu problem artıq bildirilib. Eyni şəkil, eyni ünvan və ya yaxın koordinat təkrar qəbul edilmir.");
                return;
            }

            await createProblem(type, description, location, currentLat, currentLng, imageFile, imageHash, imageFile.name, reward, priority);
        });
    } else {
        const duplicate = checkDuplicateProblem(type, location, currentLat, currentLng, "");

        if (duplicate) {
            alert("Bu problem artıq bildirilib. Eyni ünvan və ya yaxın koordinat təkrar qəbul edilmir.");
            return;
        }

        createProblem(type, description, location, currentLat, currentLng, null, "", "", reward, priority);
    }
}

async function createProblem(type, description, location, lat, lng, imageFile, imageHash, imageName, reward, priority) {
    const problem = {
        id: generateId(),
        userId: currentUser.id,
        username: currentUser.username,
        fullName: currentUser.fullName,
        type,
        description,
        location,
        lat,
        lng,
        imageHash,
        imageName: imageName || "problem-image.jpg",
        hasImage: Boolean(imageFile),
        reward,
        priority,
        status: "Gözləmədə",
        adminNote: "",
        createdAt: new Date().toLocaleString()
    };

    if (imageFile) await storeImage(problem.id, imageFile);

    problems.unshift(problem);
    saveProblems();
    renderProblems();
    clearForm();
}

function checkDuplicateProblem(type, location, lat, lng, imageHash) {
    const normalizedLocation = normalizeText(location);

    return problems.some(function (problem) {
        if (imageHash && problem.imageHash && imageHash === problem.imageHash) return true;

        if (problem.type !== type) return false;

        if (lat && lng && problem.lat && problem.lng) {
            const distance = calculateDistance(Number(lat), Number(lng), Number(problem.lat), Number(problem.lng));
            if (distance <= 100) return true;
        }

        const oldLocation = normalizeText(problem.location);
        if (oldLocation && normalizedLocation && oldLocation === normalizedLocation) return true;

        return false;
    });
}

function normalizeText(text) {
    return text.toLowerCase().trim().replace(/\s+/g, " ").replace(/[.,;:!?]/g, "");
}

function calculateDistance(lat1, lng1, lat2, lng2) {
    const earthRadius = 6371000;
    const dLat = toRadians(lat2 - lat1);
    const dLng = toRadians(lng2 - lng1);

    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return earthRadius * c;
}

function toRadians(value) {
    return value * Math.PI / 180;
}

function createImageHashFromFile(file, callback) {
    const reader = new FileReader();

    reader.onload = function (event) {
        const img = new Image();

        img.onload = function () {
            callback(createImageHash(img));
        };

        img.src = event.target.result;
    };

    reader.readAsDataURL(file);
}

function createImageHash(img) {
    const size = 8;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    canvas.width = size;
    canvas.height = size;

    ctx.drawImage(img, 0, 0, size, size);

    const imageData = ctx.getImageData(0, 0, size, size).data;
    let grayValues = [];

    for (let i = 0; i < imageData.length; i += 4) {
        grayValues.push(Math.round((imageData[i] + imageData[i + 1] + imageData[i + 2]) / 3));
    }

    const average = grayValues.reduce((sum, value) => sum + value, 0) / grayValues.length;
    return grayValues.map(value => value > average ? "1" : "0").join("");
}

function getReward(type) {
    if (type === "Açıq lyuk") return 50;
    if (type === "Su basması") return 30;
    if (type === "Yol çuxuru") return 25;
    if (type === "İşıq problemi") return 20;
    if (type === "Zibil problemi") return 15;
    return 0;
}

function getPriority(type) {
    if (type === "Açıq lyuk") return "Kritik";
    if (type === "Su basması") return "Yüksək";
    if (type === "Yol çuxuru") return "Orta";
    if (type === "İşıq problemi") return "Orta";
    if (type === "Zibil problemi") return "Aşağı";
    return "Naməlum";
}

function getVisibleProblemsForCurrentUser() {
    if (!currentUser) return [];
    if (currentUser.role === "admin") return problems;
    return problems.filter(problem => problem.username === currentUser.username);
}

function getFilteredProblems() {
    const statusFilter = document.getElementById("statusFilter").value;
    const priorityFilter = document.getElementById("priorityFilter").value;
    const visibleProblems = getVisibleProblemsForCurrentUser();

    return visibleProblems.filter(function (problem) {
        const statusOk = statusFilter === "Hamısı" || problem.status === statusFilter;
        const priorityOk = priorityFilter === "Hamısı" || problem.priority === priorityFilter;
        return statusOk && priorityOk;
    });
}

function resetFilters() {
    document.getElementById("statusFilter").value = "Hamısı";
    document.getElementById("priorityFilter").value = "Hamısı";
    renderProblems();
}

function renderProblems() {
    if (!currentUser) return;

    const problemList = document.getElementById("problemList");
    problemList.innerHTML = "";

    const visibleProblems = getVisibleProblemsForCurrentUser();
    const filteredProblems = getFilteredProblems();

    let points = 0;
    let totalProblems = visibleProblems.length;
    let reviewProblems = 0;
    let solvedProblems = 0;

    visibleProblems.forEach(function (problem) {
        if (problem.status === "Baxılır") reviewProblems++;
        if (problem.status === "Həll edildi") {
            solvedProblems++;
            points += problem.reward;
        }
    });

    if (filteredProblems.length === 0) {
        problemList.innerHTML = `<div class="empty-message">Bu filterə uyğun problem yoxdur.</div>`;
    }

    const renderedProblems = filteredProblems.slice(0, MAX_RENDERED_PROBLEMS);

    if (filteredProblems.length > MAX_RENDERED_PROBLEMS) {
        const note = document.createElement("div");
        note.className = "render-note";
        note.innerText = `Performans üçün yalnız ilk ${MAX_RENDERED_PROBLEMS} problem göstərilir. Filterdən istifadə et.`;
        problemList.appendChild(note);
    }

    renderedProblems.forEach(function (problem) {
        const problemItem = document.createElement("div");
        problemItem.className = "problem-item";

        const imageBlock = problem.hasImage ? `
            <div class="image-file-box">
                Şəkil faylı: ${problem.imageName || "problem-image.jpg"}<br>
                <button onclick="openProblemImage('${problem.id}')">Şəkli aç</button>
            </div>
        ` : "";

        const adminButtons = currentUser.role === "admin" ? `
            <div class="admin-actions">
                <span class="admin-label">Admin idarəetməsi</span><br>
                <button onclick="setProblemStatus('${problem.id}', 'Baxılır')">Baxılır et</button>
                <button onclick="setProblemStatus('${problem.id}', 'Həll edildi')">Həll edildi və xal ver</button>
                <button onclick="setProblemStatus('${problem.id}', 'Rədd edildi')" class="reject-btn">Rədd et</button>
                <button onclick="addAdminNote('${problem.id}')" class="note-btn">Admin qeydi</button>
                <button onclick="deleteImage('${problem.id}')">Şəkli sil</button>
                <button onclick="deleteProblem('${problem.id}')" class="delete-btn">Problemi sil</button>
            </div>
        ` : "";

        problemItem.innerHTML = `
            <h3>${problem.type}</h3>
            <p><strong>İstifadəçi:</strong> ${problem.fullName || problem.username} (@${problem.username})</p>
            <p><strong>Açıqlama:</strong> ${problem.description}</p>
            <p><strong>Ünvan:</strong> ${problem.location}</p>
            <p><strong>GPS/Xəritə:</strong> ${problem.lat && problem.lng ? problem.lat + ", " + problem.lng : "Seçilməyib"}</p>
            <p><strong>Prioritet:</strong> <span class="priority">${problem.priority}</span></p>
            <p><strong>Status:</strong> <span class="status">${problem.status}</span></p>
            <p><strong>Mümkün xal:</strong> ${problem.reward}</p>
            <p><strong>Tarix:</strong> ${problem.createdAt || "-"}</p>
            ${problem.adminNote ? `<p class="admin-note"><strong>Admin qeydi:</strong> ${problem.adminNote}</p>` : ""}
            ${imageBlock}
            ${adminButtons}
        `;

        stylePriority(problemItem.querySelector(".priority"), problem.priority);
        styleStatus(problemItem.querySelector(".status"), problem.status);

        problemList.appendChild(problemItem);
    });

    updateStats(totalProblems, reviewProblems, solvedProblems, points);
    updateLeaderboard();

    if (mapVisible && map) updateMapMarkers(renderedProblems);
}

async function openProblemImage(id) {
    const image = await getImage(id);

    if (!image) {
        alert("Şəkil tapılmadı. Köhnə data ola bilər və ya şəkil silinib.");
        return;
    }

    const imageUrl = typeof image === "string" ? image : URL.createObjectURL(image);

    const newTab = window.open(imageUrl, "_blank");

    if (!newTab) {
        const link = document.createElement("a");
        link.href = imageUrl;
        link.target = "_blank";
        link.click();
    }
}

function setProblemStatus(id, status) {
    if (!currentUser || currentUser.role !== "admin") {
        alert("Bu əməliyyat yalnız admin üçündür.");
        return;
    }

    const problem = problems.find(p => String(p.id) === String(id));
    if (!problem) {
        alert("Problem tapılmadı.");
        return;
    }

    problem.status = status;

    if (status === "Həll edildi") {
        awardProblemPoints(problem);
    }

    saveProblems();
    renderProblems();
}

function addAdminNote(id) {
    if (!currentUser || currentUser.role !== "admin") {
        alert("Bu əməliyyat yalnız admin üçündür.");
        return;
    }

    const problem = problems.find(p => String(p.id) === String(id));
    if (!problem) {
        alert("Problem tapılmadı.");
        return;
    }

    const note = prompt("Admin qeydi yaz:", problem.adminNote || "");
    if (note === null) return;

    problem.adminNote = note.trim();
    saveProblems();
    renderProblems();
}

async function deleteImage(id) {
    if (!currentUser || currentUser.role !== "admin") {
        alert("Bu əməliyyat yalnız admin üçündür.");
        return;
    }

    const problem = problems.find(p => String(p.id) === String(id));
    if (!problem) return;

    if (!problem.hasImage) {
        alert("Bu problemdə şəkil yoxdur.");
        return;
    }

    const ok = confirm("Yalnız şəkli silmək istəyirsən? Problem və xal qalacaq.");
    if (!ok) return;

    problem.hasImage = false;
    problem.imageName = "";
    problem.imageHash = "";
    delete problem.image;

    await deleteStoredImage(id);
    saveProblems();
    renderProblems();
}

function deleteProblem(id) {
    if (!currentUser || currentUser.role !== "admin") {
        alert("Bu əməliyyat yalnız admin üçündür.");
        return;
    }

    const ok = confirm("Problemi tam silmək istəyirsən?");
    if (!ok) return;

    problems = problems.filter(p => String(p.id) !== String(id));
    deleteStoredImage(id);
    saveProblems();
    renderProblems();
}

function updateStats(totalProblems, reviewProblems, solvedProblems, points) {
    document.getElementById("totalProblems").innerText = totalProblems;
    document.getElementById("reviewProblems").innerText = reviewProblems;
    document.getElementById("solvedProblems").innerText = solvedProblems;

    const allTimePoints = Object.values(userPoints).reduce((sum, value) => sum + Number(value || 0), 0);

    const totalPointsElement = document.getElementById("totalPoints");
    if (totalPointsElement) totalPointsElement.innerText = allTimePoints;

    const pointsElement = document.getElementById("points");
    if (pointsElement && currentUser && currentUser.role === "citizen") {
        pointsElement.innerText = getUserPoints(currentUser.username);
    }
}

function getUserPoints(username) {
    return Number(userPoints[username] || 0);
}

function updateLeaderboard() {
    const leaderboard = document.getElementById("leaderboard");

    const sortedUsers = Object.entries(userPoints)
        .filter(([username, points]) => Number(points) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]));

    if (sortedUsers.length === 0) {
        leaderboard.innerHTML = "<li>Hələ xal qazanan yoxdur</li>";
        return;
    }

    leaderboard.innerHTML = "";

    sortedUsers.forEach(function ([username, points]) {
        const foundUser = users.find(user => user.username === username);
        const name = foundUser ? foundUser.fullName : username;

        const li = document.createElement("li");
        li.innerText = `${name} (@${username}) — ${points} xal`;
        leaderboard.appendChild(li);
    });
}

function updateMapMarkers(filteredProblems) {
    if (!map || !markerLayer) return;

    markerLayer.clearLayers();

    filteredProblems.forEach(function (problem) {
        if (problem.lat && problem.lng) {
            const marker = L.marker([Number(problem.lat), Number(problem.lng)]).addTo(markerLayer);
            marker.bindPopup(`
                <strong>${problem.type}</strong><br>
                Status: ${problem.status}<br>
                Prioritet: ${problem.priority}<br>
                Ünvan: ${problem.location}<br>
                İstifadəçi: ${problem.fullName || problem.username}
            `);
        }
    });

    setTimeout(() => {
        if (map) map.invalidateSize();
    }, 100);
}

function stylePriority(element, priority) {
    element.style.fontWeight = "bold";
    if (priority === "Kritik") element.style.color = "red";
    else if (priority === "Yüksək") element.style.color = "orange";
    else if (priority === "Orta") element.style.color = "#2563eb";
    else if (priority === "Aşağı") element.style.color = "green";
}

function styleStatus(element, status) {
    element.style.fontWeight = "bold";
    if (status === "Gözləmədə") element.style.color = "#ca8a04";
    else if (status === "Baxılır") element.style.color = "#2563eb";
    else if (status === "Həll edildi") element.style.color = "green";
    else if (status === "Rədd edildi") element.style.color = "red";
}

function clearForm() {
    document.getElementById("description").value = "";
    document.getElementById("location").value = "";
    document.getElementById("problemImage").value = "";
    clearSelectedLocation();
}

function exportCSV() {
    if (!currentUser || currentUser.role !== "admin") {
        alert("CSV hesabat yalnız admin üçün mümkündür.");
        return;
    }

    const rows = [
        ["ID", "İstifadəçi", "Problem", "Ünvan", "Prioritet", "Status", "Xal", "Tarix", "Şəkil", "Admin qeydi"]
    ];

    problems.forEach(problem => {
        rows.push([
            problem.id,
            problem.username,
            problem.type,
            problem.location,
            problem.priority,
            problem.status,
            problem.reward,
            problem.createdAt || "",
            problem.hasImage ? (problem.imageName || "var") : "yoxdur",
            problem.adminNote || ""
        ]);
    });

    const csvContent = rows.map(row =>
        row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")
    ).join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = "smart-problem-map-report.csv";
    link.click();

    URL.revokeObjectURL(url);
}

function generateId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString() + "-" + Math.random().toString(36).substring(2, 12);
}
