// ==========================================
// CONFIGURATION & API KEYS
// ==========================================
// Variables will be populated from the UI Modal to avoid hardcoding secrets.

let OPENAI_API_KEY = "";
let GITHUB_PAT = "";
let GITHUB_REPO_OWNER = "";
let GITHUB_REPO_NAME = "";
// The specific folder where the markdown file will be pushed. Leave as an empty string ("") for the root folder.
const GITHUB_TARGET_FOLDER = "posts";


// ==========================================
// UI ELEMENTS
// ==========================================
const recordBtn = document.getElementById("record-btn");
const stopBtn = document.getElementById("stop-btn");
const statusLog = document.getElementById("status-log");

// Modal Elements
const configModal = document.getElementById("config-modal");
const saveConfigBtn = document.getElementById("save-config-btn");

let mediaRecorder;
let audioChunks = [];


// ==========================================
// APP INITIALIZATION & CONFIGURATION
// ==========================================
window.addEventListener('DOMContentLoaded', () => {
    // Show modal on load
    configModal.classList.add('active');
});

saveConfigBtn.addEventListener('click', () => {
    OPENAI_API_KEY = document.getElementById('openai-key').value.trim();
    GITHUB_PAT = document.getElementById('github-pat').value.trim();
    GITHUB_REPO_OWNER = document.getElementById('github-owner').value.trim();
    GITHUB_REPO_NAME = document.getElementById('github-repo').value.trim();

    if (!OPENAI_API_KEY || !GITHUB_PAT || !GITHUB_REPO_OWNER || !GITHUB_REPO_NAME) {
        alert("Please fill in all configuration fields to proceed.");
        return;
    }

    // Hide modal once configured
    configModal.classList.remove('active');
    logStatus("Configuration saved temporarily for this session.");
});


// ==========================================
// UTILITY: LOGGING
// ==========================================
/**
 * Helper to display progress logs in the UI text area.
 */
function logStatus(message) {
    const timestamp = new Date().toLocaleTimeString();
    statusLog.value += `[${timestamp}] ${message}\n`;
    statusLog.scrollTop = statusLog.scrollHeight;
    console.log(`[${timestamp}] ${message}`);
}


// ==========================================
// PIPELINE 1: AUDIO CAPTURE
// ==========================================
/**
 * Prompts user for microphone access and sets up the MediaRecorder.
 */
async function initAudioCapture() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaRecorder = new MediaRecorder(stream);

        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                audioChunks.push(event.data);
            }
        };

        mediaRecorder.onstop = async () => {
            const audioBlob = new Blob(audioChunks, { type: "audio/webm" });
            audioChunks = []; // Clear chunks for the next recording

            logStatus("Recording stopped. Starting audio processing pipeline...");
            await processAudioPipeline(audioBlob);
        };

    } catch (err) {
        logStatus(`Error accessing microphone: ${err.message}`);
        console.error("Microphone Access Error:", err);
    }
}

recordBtn.addEventListener("click", async () => {
    if (!mediaRecorder) {
        await initAudioCapture();
    }

    // Ensure we don't start it again if it's already active
    if (mediaRecorder && mediaRecorder.state === "inactive") {
        mediaRecorder.start();
        recordBtn.disabled = true;
        stopBtn.disabled = false;
        logStatus("Recording started... Speak now.");
    }
});

stopBtn.addEventListener("click", () => {
    if (mediaRecorder && mediaRecorder.state === "recording") {
        mediaRecorder.stop();
        recordBtn.disabled = false;
        stopBtn.disabled = true;
    }
});


// ==========================================
// MAIN PROCESSING PIPELINE
// ==========================================
/**
 * The master function coordinating all API pipelines after audio is captured.
 */
async function processAudioPipeline(audioBlob) {
    try {
        // 1. Transcription 
        logStatus("1/3: Sending audio to Whisper API for transcription...");
        const transcript = await transcribeAudio(audioBlob);
        logStatus(`Transcription complete: "${transcript.substring(0, 50)}..."`);

        // 2. Content Structuring
        logStatus("2/3: Structuring transcript into Markdown blog post...");
        const markdownContent = await structureContentToMarkdown(transcript);
        logStatus("Markdown generated successfully.");

        // 3. Publishing to GitHub
        logStatus("3/3: Pushing structured Markdown to GitHub repo...");
        const response = await publishToGitHub(markdownContent);
        logStatus(`Successfully published! 🚀 URL: ${response.content.html_url}`);

    } catch (error) {
        logStatus(`Pipeline Failed: ${error.message}`);
        console.error("Full pipeline error:", error);
    }
}


// ==========================================
// PIPELINE 2: TRANSCRIPTION (OpenAI Whisper)
// ==========================================
/**
 * Takes the raw audioBlob and returns transcribed text via Whisper.
 */
async function transcribeAudio(audioBlob) {
    const formData = new FormData();
    formData.append("file", audioBlob, "recording.webm");
    formData.append("model", "whisper-1");

    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${OPENAI_API_KEY}`
        },
        body: formData
    });

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(`Whisper API Error: ${errorData.error?.message || response.statusText}`);
    }

    const data = await response.json();
    return data.text;
}


// ==========================================
// PIPELINE 3: CONTENT STRUCTURING (OpenAI LLM)
// ==========================================
/**
 * Takes rough transcribed text and outputs strictly structured markdown.
 */
async function structureContentToMarkdown(transcriptText) {
    const systemPrompt = `You are an expert technical blog writer and content structurer. 
Take the user's raw spoken transcript and structure it into a cohesive, professional markdown blog post.

Requirements:
1. Provide a catchy Title format as an H1 (# Title).
2. Clean up any spoken disfluencies or filler words.
3. Organize the content logically with H2/H3 headings, paragraphs, and lists where appropriate.
4. IMPORTANT: Output ONLY valid, raw Markdown text. Do NOT wrap your output in markdown code block formatting (e.g. no \`\`\`markdown and no \`\`\` at the end). Just return the direct markdown content itself.`;

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${OPENAI_API_KEY}`
        },
        body: JSON.stringify({
            model: "gpt-4o", // You can substitute gpt-4o-mini here as needed
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: `Here is the raw spoken transcript:\n\n${transcriptText}` }
            ],
            temperature: 0.7
        })
    });

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(`LLM API Error: ${errorData.error?.message || response.statusText}`);
    }

    const data = await response.json();
    let content = data.choices[0].message.content.trim();

    // Safety check: remove backticks if the model still includes them despite instructions
    if (content.startsWith("```markdown")) {
        content = content.replace(/^```markdown\n/, "").replace(/\n```$/, "");
    } else if (content.startsWith("```")) {
        content = content.replace(/^```\n/, "").replace(/\n```$/, "");
    }

    return content;
}


// ==========================================
// PIPELINE 4: PUBLISHING (GitHub REST API)
// ==========================================
/**
 * Pushes raw markdown string to a GitHub repo using standard REST PUT endpoint.
 */
async function publishToGitHub(markdownContent) {
    // Scaffold file name dynamically (e.g., post-2023-10-24T12-30-00.md)
    const dateStr = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `post-${dateStr}.md`;

    // Construct the GitHub relative repository path
    const path = GITHUB_TARGET_FOLDER ? `${GITHUB_TARGET_FOLDER}/${filename}` : filename;
    const apiUrl = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${path}`;

    // GitHub API requires Base64 encoded content.
    // We encode uri components to handle any potential unicode strings gracefully.
    const encodedContent = btoa(unescape(encodeURIComponent(markdownContent)));

    const response = await fetch(apiUrl, {
        method: "PUT",
        headers: {
            "Authorization": `token ${GITHUB_PAT}`,
            "Content-Type": "application/json",
            "Accept": "application/vnd.github.v3+json"
        },
        body: JSON.stringify({
            message: `feat: automatic publish via Voice-to-Blog POC (${filename})`,
            content: encodedContent
        })
    });

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(`GitHub API Error: ${errorData.message || response.statusText}`);
    }

    return await response.json();
}
