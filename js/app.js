import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, runTransaction, onSnapshot } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-analytics.js";

// --- KONFIGURASI FIREBASE ---
const firebaseConfig = {
    apiKey: "AIzaSyCuhmevYBaj2VvZXEjGFeYe_DY2QmdopHc",
    authDomain: "goresanaksara-1a234.firebaseapp.com",
    projectId: "goresanaksara-1a234",
    storageBucket: "goresanaksara-1a234.firebasestorage.app",
    messagingSenderId: "975817245608",
    appId: "1:975817245608:web:9882ec9b72a47df662d39d",
    measurementId: "G-N15WLSV8Z5"
};

// Initialize Firebase Services
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const analytics = getAnalytics(app);

// Sign in anonymously agar bisa akses database jika rules membutuhkan auth
signInAnonymously(auth).catch((error) => {
    console.error("Gagal login anonim ke Firebase:", error);
});

// --- GEMINI API CONFIG ---
const API_KEY = "AIzaSyDdNnIl0BFnK3ChmdMp5zE6dxod70AS3og";
const MAX_DAILY_QUOTA = 20;

// --- VARIABLES ---
let currentChallenge = null;
let lastFeedbackMarkdown = "";
let currentGlobalUsage = 0;
let isSystemOffline = false; // Flag jika AI Error (selain kuota habis)

// --- DATABASE OFFLINE ---
const offlineData = {
    genres: [
        "Cyberpunk Nusantara", "Misteri Sejarah Majapahit", "Realisme Magis Pedesaan",
        "Thriller Psikologis di Kos-kosan", "Romansa Dystopia Jakarta", "Horor Folklor Modern",
        "Sci-Fi Biopunk Tropis", "Drama Keluarga Lintas Dimensi", "Komedi Gelap Perkantoran",
        "Petualangan Steampunk Kolonial"
    ],
    ideas: [
        "Seorang protagonis yang bisa mencium kebohongan dari bau keringat.",
        "Dunia di mana hujan turun ke atas, bukan ke bawah.",
        "Sebuah warung kopi yang buka di celah waktu antara detik ke-59 dan menit baru.",
        "Karakter utama menemukan buku harian yang ditulis oleh dirinya sendiri dari masa depan.",
        "Teknologi yang memungkinkan orang menjual kenangan buruk mereka.",
        "Seorang hantu yang takut menakut-nakuti manusia.",
        "Kota yang tenggelam setiap malam dan muncul kembali saat fajar.",
        "Sebuah aplikasi kencan yang menjodohkan orang berdasarkan cara mereka mati nanti.",
        "Seseorang terbangun dan menyadari semua orang di dunia menghilang kecuali satu musuhnya.",
        "Pewaris tahta kerajaan gaib yang lebih memilih jadi driver ojol."
    ],
    premises: [
        "Dia harus menyelamatkan orang yang paling dia benci untuk mencegah kiamat lokal.",
        "Untuk mendapatkan kembali ingatannya, dia harus mengkhianati satu-satunya teman yang dia miliki.",
        "Kejadian aneh dimulai ketika dia menemukan pintu tua di dinding kamarnya yang sebelumnya tidak ada.",
        "Dia diberi kesempatan mengulang satu hari yang sama selamanya, tapi setiap pengulangan mengurangi usianya.",
        "Sebuah surat misterius datang, mengklaim bahwa kehidupan yang dia jalani hanyalah simulasi beta.",
        "Dia dituduh melakukan kejahatan yang belum terjadi, dan bukti-buktinya sangat meyakinkan.",
        "Perjalanan pulang kampung berubah menjadi mimpi buruk ketika jalan tol tidak berujung.",
        "Dia menemukan bahwa kucing peliharaannya adalah agen rahasia dari peradaban kuno.",
        "Setiap kali dia berbohong, satu bagian tubuhnya menjadi transparan.",
        "Dia harus memenangkan debat melawan bayangannya sendiri untuk bisa bangun dari koma."
    ]
};

// --- FIREBASE QUOTA LOGIC ---

function initQuotaListener() {
    const docRef = doc(db, "daily_limits", "global");

    onSnapshot(docRef, (docSnapshot) => {
        const today = new Date().toDateString();
        const loader = document.getElementById('quotaLoader');
        const text = document.getElementById('quotaText');

        if(loader) loader.classList.add('hidden');
        if(text) text.classList.remove('hidden');

        if (docSnapshot.exists()) {
            const data = docSnapshot.data();

            // Reset visual jika hari berganti
            if (data.date !== today) {
                currentGlobalUsage = 0;
                // Reset status offline juga karena hari baru mungkin limit API reset
                isSystemOffline = false;
            } else {
                currentGlobalUsage = data.count || 0;
            }
        } else {
            currentGlobalUsage = 0;
        }

        updateQuotaUI();
    }, (error) => {
        console.error("Error listening to quota:", error);
        // Jika koneksi ke Firebase gagal, anggap offline
        isSystemOffline = true;
        updateQuotaUI();
    });
}

async function consumeQuota() {
    const docRef = doc(db, "daily_limits", "global");
    const today = new Date().toDateString();

    try {
        const result = await runTransaction(db, async (transaction) => {
            const sfDoc = await transaction.get(docRef);

            if (!sfDoc.exists()) {
                transaction.set(docRef, { date: today, count: 1 });
                return "success";
            }

            const data = sfDoc.data();

            if (data.date !== today) {
                transaction.update(docRef, { date: today, count: 1 });
                return "success";
            }

            if (data.count >= MAX_DAILY_QUOTA) {
                return "limit_reached";
            }

            transaction.update(docRef, { count: data.count + 1 });
            return "success";
        });

        if (result === "limit_reached") {
            throw new Error("QUOTA_EXCEEDED");
        }
        return true;

    } catch (e) {
        console.error("Quota Transaction Failed:", e);
        throw e;
    }
}

function updateQuotaUI() {
    const indicator = document.getElementById('quotaIndicator');
    const text = document.getElementById('quotaText');
    const modeInd = document.getElementById('modeIndicator');
    const evalInfo = document.getElementById('evaluationInfo');

    // In multi-page, elements might not exist on all pages.
    if (!indicator || !text) return;

    // Logika Gabungan: Kuota Habis ATAU Sistem Error
    let remaining = Math.max(0, MAX_DAILY_QUOTA - currentGlobalUsage);

    // Jika sistem dideteksi offline (misal API Error), paksa tampilan 0/Merah
    if (isSystemOffline) {
        remaining = 0;
    }

    text.innerText = `${remaining}/${MAX_DAILY_QUOTA}`;

    if (remaining === 0) {
        indicator.classList.remove('bg-green-500');
        indicator.classList.add('bg-red-500');
        text.classList.add('text-red-600');

        if(modeInd) {
            modeInd.classList.remove('hidden');
            if (isSystemOffline) {
                modeInd.innerHTML = `Mode: <span class="text-red-600">Offline (Gangguan Sistem)</span>`;
            } else {
                modeInd.innerHTML = `Mode: <span class="text-mustard-dark">Pustaka Offline (Kuota Habis)</span>`;
            }
        }

        if(evalInfo) {
            if(isSystemOffline){
                 evalInfo.innerText = "Evaluasi tidak tersedia (Gangguan Sistem)";
            }else{
                 evalInfo.innerText = "Evaluasi tidak tersedia (Kuota Habis)";
            }
            evalInfo.classList.remove('hidden');
        }
    } else {
        indicator.classList.add('bg-green-500');
        indicator.classList.remove('bg-red-500');
        text.classList.remove('text-red-600');

        if(modeInd) {
            modeInd.classList.remove('hidden');
            modeInd.innerHTML = `Mode: <span class="text-green-600">AI Online</span>`;
        }
        if(evalInfo) evalInfo.classList.add('hidden');
    }
}

// --- GEMINI API CALLER ---
async function callGemini(prompt) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${API_KEY}`;

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }]
        })
    });

    if (!response.ok) {
        // Deteksi spesifik jika error dari AI (misal 429 Too Many Requests atau 400 Bad Request)
        throw new Error('AI_ERROR');
    }
    const data = await response.json();
    return data.candidates[0].content.parts[0].text;
}

// --- OFFLINE GENERATOR ---
function generateOfflineChallenge() {
    const g = offlineData.genres[Math.floor(Math.random() * offlineData.genres.length)];
    const i = offlineData.ideas[Math.floor(Math.random() * offlineData.ideas.length)];
    const p = offlineData.premises[Math.floor(Math.random() * offlineData.premises.length)];

    return {
        genre: g,
        ide_unik: i,
        premis: p,
        is_offline: true
    };
}

// --- GLOBAL FUNCTIONS ---

window.generateChallenge = async function() {
    const btn = document.getElementById('generateBtn');
    const btnText = document.getElementById('genBtnText');
    const loader = document.getElementById('genBtnLoader');
    const icon = document.getElementById('genBtnIcon');

    if(btn) btn.disabled = true;
    if(loader) loader.classList.remove('hidden');
    if(icon) icon.classList.add('hidden');

    try {
        // 1. Coba konsumsi kuota Firebase
        // Jika sistem sudah terdeteksi offline sebelumnya, jangan coba ambil kuota
        if (isSystemOffline) throw new Error("AI_ERROR");

        await consumeQuota();

        // 2. Jika kuota aman, coba panggil AI
        if(btnText) btnText.innerText = "Meracik Ide (AI)...";
        const prompt = `
            Berikan saya tantangan menulis cerita pendek dalam Bahasa Indonesia.
            Format output HARUS JSON valid tanpa markdown block code.
            Struktur JSON:
            {
                "genre": "Genre cerita (misal: Cyberpunk Jawa, Misteri Sejarah, dll)",
                "ide_unik": "Satu kalimat ide inti yang tidak biasa",
                "premis": "Premis cerita yang spesifik dan menantang (maksimal 2 kalimat)"
            }
            Pastikan idenya kreatif, sastrawi, dan memancing imajinasi.
        `;

        let result = await callGemini(prompt);
        result = result.replace(/```json/g, '').replace(/```/g, '').trim();
        currentChallenge = JSON.parse(result);
        currentChallenge.is_offline = false;

    } catch (error) {
        // LOGIKA DETEKSI ERROR & SWITCH MODE

        let modalTitle = "Koneksi/AI Error";
        let modalMsg = "Gagal menghubungi AI. Mengalihkan ke Mode Offline.";

        if (error.message === "QUOTA_EXCEEDED") {
            modalTitle = "Kuota Global Habis";
            modalMsg = "Kuota harian (20 request) telah habis. Anda dialihkan ke <b>Mode Pustaka Offline</b>.";
        } else if (error.message === "AI_ERROR" || error.message.includes("fetch")) {
            // Ini yang diminta: Deteksi error AI dan matikan indikator
            isSystemOffline = true;
            updateQuotaUI(); // Update UI jadi Merah
            modalTitle = "Gangguan Sistem AI";
            modalMsg = "Maaf, sistem AI sedang mengalami gangguan atau limit. Sistem otomatis beralih ke <b>Mode Offline</b>.";
        } else {
            console.error(error);
        }

        window.showModal(modalTitle, modalMsg);

        // Generate Offline Content
        if(btnText) btnText.innerText = "Mengambil Ide Pustaka...";
        await new Promise(r => setTimeout(r, 500));
        currentChallenge = generateOfflineChallenge();
    }

    // Save to sessionStorage and render/redirect
    sessionStorage.setItem('currentChallenge', JSON.stringify(currentChallenge));

    const resGenre = document.getElementById('resGenre');
    if (resGenre) {
        // We are on index.html
        resGenre.innerText = currentChallenge.genre;
        document.getElementById('resIdea').innerText = currentChallenge.ide_unik;
        document.getElementById('resPremise').innerText = currentChallenge.premis;

        document.getElementById('challengeCard').classList.remove('hidden');

        setTimeout(() => {
            document.getElementById('challengeCard').scrollIntoView({behavior: 'smooth', block: 'center'});
        }, 100);

        if(btn) btn.disabled = false;
        if(btnText) btnText.innerText = "Buat Tantangan Baru";
        if(loader) loader.classList.add('hidden');
        if(icon) icon.classList.remove('hidden');
    } else {
        // Fallback if not on index
        window.location.href = 'write.html';
    }
};

window.submitStory = async function() {
    // try to load currentChallenge from sessionStorage if not set
    if (!currentChallenge) {
        const stored = sessionStorage.getItem('currentChallenge');
        if (stored) currentChallenge = JSON.parse(stored);
        if (!currentChallenge) return;
    }

    // Cek visual
    if (currentGlobalUsage >= MAX_DAILY_QUOTA || isSystemOffline) {
         window.showModal("Fitur Tidak Tersedia", "Maaf, fitur evaluasi tidak tersedia saat ini (Kuota Habis atau Gangguan Sistem). Silakan unduh cerpen Anda.");
         return;
    }

    const storyText = document.getElementById('storyInput').value;
    const wordCount = parseInt(document.getElementById('wordCount').innerText);
    const btn = document.getElementById('submitBtn');
    const btnText = document.getElementById('subBtnText');
    const loader = document.getElementById('subBtnLoader');

    if(btn) btn.disabled = true;
    if(btnText) btnText.innerText = "Sedang Mengulas...";
    if(loader) loader.classList.remove('hidden');

    try {
        await consumeQuota();

        const prompt = `
            Bertindaklah sebagai editor fiksi senior.
            TANTANGAN: Genre: ${currentChallenge.genre}, Ide: ${currentChallenge.ide_unik}, Premis: ${currentChallenge.premis}
            CERITA PENGGUNA (${wordCount} kata):
            "${storyText.substring(0, 15000)}"
            TUGAS: Berikan ulasan mendalam (Markdown).
        `;

        const result = await callGemini(prompt);
        lastFeedbackMarkdown = result;

        // Save to sessionStorage and redirect
        sessionStorage.setItem('lastFeedbackMarkdown', result);
        sessionStorage.setItem('userStory', storyText);

        window.showModal("PENTING: Unduh Karyamu!", "Harap segera unduh cerpen dan hasil evaluasi Anda.<br>Data pada browser ini hanya bersifat sementara.");

        setTimeout(() => {
             window.location.href = 'feedback.html';
        }, 2000);

    } catch (error) {
        if (error.message === "AI_ERROR" || error.message.includes("fetch")) {
            isSystemOffline = true;
            updateQuotaUI();
            window.showModal("Gagal Evaluasi", "Terjadi gangguan pada sistem AI. Silakan coba lagi nanti atau unduh cerpen Anda.");
        } else if (error.message === "QUOTA_EXCEEDED") {
             window.showModal("Kuota Habis", "Maaf, saat proses berjalan, kuota global telah habis.");
        } else {
             window.showModal("Error", "Terjadi kesalahan. Silakan coba lagi.");
        }
    } finally {
        if(btn) btn.disabled = false;
        if(btnText) btnText.innerText = "Kirim untuk Evaluasi AI";
        if(loader) loader.classList.add('hidden');
    }
};

window.downloadDocument = function() {
    let cChallenge = currentChallenge;
    if (!cChallenge) {
        const stored = sessionStorage.getItem('currentChallenge');
        if (stored) cChallenge = JSON.parse(stored);
        if (!cChallenge) return;
    }

    let lFeedback = lastFeedbackMarkdown;
    if (!lFeedback) {
        lFeedback = sessionStorage.getItem('lastFeedbackMarkdown') || "";
    }

    const storyInputEl = document.getElementById('storyInput');
    let storyText = storyInputEl ? storyInputEl.value.replace(/\n/g, "<br>") : "";
    if (!storyText) {
        const storedStory = sessionStorage.getItem('userStory');
        storyText = storedStory ? storedStory.replace(/\n/g, "<br>") : "<em>Teks cerita tidak tersedia.</em>";
    }
    const feedbackHtml = lFeedback ? marked.parse(lFeedback) : "<p><em>Evaluasi tidak tersedia.</em></p>";

    const content = `
        <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
        <head><meta charset="utf-8"><title>${cChallenge.genre}</title></head>
        <body style="font-family: 'Times New Roman', serif;">
            <h1>${cChallenge.genre}</h1>
            <p><strong>Ide:</strong> ${cChallenge.ide_unik}</p>
            <p><strong>Premis:</strong> ${cChallenge.premis}</p>
            <hr>
            ${storyText}
            <hr>
            <h3>Evaluasi AI</h3>
            ${feedbackHtml}
        </body>
        </html>
    `;
    const blob = new Blob(['\ufeff', content], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Cendekia_Aksara_${Date.now()}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

// --- MODAL UTILS ---
window.showModal = function(title, message) {
    const modalTitle = document.getElementById('modalTitle');
    const modalMsg = document.getElementById('modalMessage');
    const modal = document.getElementById('customModal');

    if(modalTitle) modalTitle.innerText = title;
    if(modalMsg) modalMsg.innerHTML = message;
    if(modal) modal.classList.add('active');
};

window.closeModal = function() {
    const modal = document.getElementById('customModal');
    if(modal) modal.classList.remove('active');
};


// --- EXPORTED INIT LOGIC ---
export function initWritingLogic() {
    const storyInput = document.getElementById('storyInput');
    const wordCountDisplay = document.getElementById('wordCount');
    const submitBtn = document.getElementById('submitBtn');
    const warningText = document.getElementById('warningText');
    const wordCountBadge = document.getElementById('wordCountBadge');

    if (storyInput) {
        storyInput.addEventListener('input', () => {
            const text = storyInput.value.trim();
            const count = text.length === 0 ? 0 : text.split(/\s+/).length;
            if(wordCountDisplay) wordCountDisplay.innerText = count;

            const isWordCountValid = count >= 700 && count <= 5000;
            // Cek visual quota & status sistem
            const quotaAvailable = (currentGlobalUsage < MAX_DAILY_QUOTA) && !isSystemOffline;

            if (isWordCountValid) {
                if(wordCountBadge) {
                    wordCountBadge.classList.replace('bg-red-500', 'bg-green-100');
                    wordCountBadge.classList.replace('text-white', 'text-green-800');
                }
                if(warningText) warningText.innerText = "";

                if (quotaAvailable) {
                    if(submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.classList.remove('bg-gray-300', 'text-gray-500', 'cursor-not-allowed');
                        submitBtn.classList.add('bg-navy', 'text-white', 'hover:bg-opacity-90');
                    }
                } else {
                    if(submitBtn) {
                        submitBtn.disabled = true;
                        submitBtn.classList.add('bg-gray-300', 'text-gray-500', 'cursor-not-allowed');
                        submitBtn.classList.remove('bg-navy', 'text-white', 'hover:bg-opacity-90');
                    }
                    if(warningText) {
                        if (isSystemOffline) {
                            warningText.innerText = "Kata terpenuhi, namun sistem sedang gangguan (Offline).";
                        } else {
                            warningText.innerText = "Kata terpenuhi, namun kuota evaluasi global habis.";
                        }
                        warningText.classList.replace('text-red-500', 'text-mustard-dark');
                    }
                }
            } else {
                if(submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.classList.add('bg-gray-300', 'text-gray-500', 'cursor-not-allowed');
                    submitBtn.classList.remove('bg-navy', 'text-white', 'hover:bg-opacity-90');
                }
                if(wordCountBadge) {
                    wordCountBadge.classList.replace('bg-green-100', 'bg-red-500');
                    wordCountBadge.classList.replace('text-green-800', 'text-white');
                }
                if(warningText) {
                    warningText.classList.replace('text-mustard-dark', 'text-red-500');
                    if (count < 700) {
                        warningText.innerText = `Masih kurang ${700 - count} kata lagi (Minimal 700).`;
                    } else if (count > 5000) {
                        warningText.innerText = `Kelebihan ${count - 5000} kata (Maksimal 5000).`;
                    }
                }
            }
        });
    }
}

// --- INIT ---
lucide.createIcons();
initQuotaListener();
