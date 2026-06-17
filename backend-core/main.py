import os
import json
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from groq import Groq     # Intercepts all text processing with zero daily limit restrictions
import io
from pypdf import PdfReader

app = FastAPI(title="Groq-Charged High-Throughput Interview Core", version="4.0.0")

from fastapi.middleware.cors import CORSMiddleware

# ... existing code ...

origins = [
    "http://localhost:5173",
    "https://ai-interview-simulator-azure.vercel.app"  # ◄── Ensure this exact URL is here without a trailing slash
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize both Cloud API client environments
AUDIO_KEY = os.environ.get("GEMINI_AUDIO_KEY")
GROQ_KEY = os.environ.get("GROQ_API_KEY")

if not AUDIO_KEY or not GROQ_KEY:
    print("⚠️ WARNING: Make sure both GEMINI_AUDIO_KEY and GROQ_API_KEY are configured in PowerShell variables!")

# Instantiate the Groq client object natively
groq_client = Groq(api_key=GROQ_KEY)


# ─── ENDPOINT 1: GROQ INFERENCE (Resume Analysis & Initial Query) ───
@app.post("/api/v1/generate-questions")
async def upload_resume(file: UploadFile = File(...)):
    if not file.filename.endswith('.pdf'):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")
    try:
        # Read the raw binary array data into memory
        pdf_bytes = await file.read()
        
        # 🧠 THE FIX: Parse the binary code array directly into human-readable text
        pdf_stream = io.BytesIO(pdf_bytes)
        reader = PdfReader(pdf_stream)
        
        extracted_text = ""
        for page in reader.pages:
            text = page.extract_text()
            if text:
                extracted_text += text + "\n"
                
        # Safe fallback boundary check if PDF extraction returns blank spaces
        if not extracted_text.strip():
            extracted_text = "Fallback Profile: Full Stack Engineer specializing in FastAPI and React UI."
            print("⚠️ WARNING: PDF parsing extracted empty text array strings.")

        # Limit payload text chunk length to prevent exceeding token limits
        resume_clean_context = extracted_text[:4000] 
        
        system_prompt = (
            "You are a strict technical interviewer talking directly to the candidate. "
            "Review the candidate's parsed resume and ask them ONE sharp, direct opening question. "
            "CRITICAL RULES:\n"
            "1. Speak directly to the candidate using 'you' and refer to yourself as 'I'.\n"
            "2. Never use phrases like 'the candidate', 'based on the resume', or 'here is a question'.\n"
            "3. Do not ask the candidate to write code or complete practical exercises.\n"
            "4. Output ONLY the raw conversational question text itself. No introductory fluff."
        )
        completion = groq_client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Candidate Resume Profile Data Context:\n{resume_clean_context}"}
            ],
            temperature=0.7
        )
        
        return {"initial_question": completion.choices[0].message.content.strip(), "filename": file.filename}
    except Exception as e:
        print(f"❌ Resume Extraction Error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


# ─── ENDPOINT 2: GEMINI AUDIO KEY (Transcription Load Isolator) ───
# ─── ENDPOINT 2: GROQ AUDIO TRANSCRIBER (Whisper Large V3) ───
@app.post("/api/v1/process-audio")
async def process_audio(file: UploadFile = File(...)):
    # Create a clean local naming string for the buffer file
    temp_audio_name = f"temp_{file.filename}"
    try:
        # Read incoming stream data and cache it locally to disk temporarily
        audio_data = await file.read()
        with open(temp_audio_name, "wb") as buffer:
            buffer.write(audio_data)
            
        # Invoke Groq's high-speed transcription model natively
        with open(temp_audio_name, "rb") as audio_file:
            translation = groq_client.audio.transcriptions.create(
                file=(temp_audio_name, audio_file.read()),
                model="whisper-large-v3",
                prompt="The user is answering a technical engineering interview question. Transcribe accurately.",
                language="en"
            )
            
        # Clean up the temporary local file from your workspace
        if os.path.exists(temp_audio_name): 
            os.remove(temp_audio_name)
            
        return {"transcript": translation.text.strip()}
        
    except Exception as e:
        print(f"❌ Groq Transcription Error: {str(e)}")
        if os.path.exists(temp_audio_name): 
            os.remove(temp_audio_name)
        raise HTTPException(status_code=500, detail=str(e))


# ─── ENDPOINT 3: GROQ INSTANT INFERENCE (State Machine Step Turn) ───
@app.post("/api/v1/chat-turn")
async def chat_turn(payload: dict):
    history = payload.get("history", [])
    
    # 🧠 Python tracks the truth, ignoring LLM hallucination variances
    current_depth = int(payload.get("drill_depth", 0))
    total_questions_asked = int(payload.get("total_questions_asked", 1))
    
    # Increment our absolute total global interview counter immediately
    total_questions_asked += 1
    
    # 🏁 SYSTEM GATE 1: Hard termination cap at 5 total question cycles
    if total_questions_asked >= 5:
        return {
            "drill_depth": 0,
            "next_question": "",
            "is_complete": True
        }
        
    try:
        formatted_history = ""
        for entry in history:
            role = "Interviewer" if entry['role'] == 'assistant' else "Candidate"
            formatted_history += f"{role}: {entry['text']}\n"

        # Base instructions depending on our strictly computed depth layer
        # Base instructions depending on our strictly computed depth layer
        if current_depth < 2:
            system_instruction = (
                "You are an elite technical interviewer conducting an oral microphone interview. "
                "You are talking directly to the candidate. Review the interview history and their last answer. "
                "Ask ONE sharp, direct conceptual follow-up question probing deeper into that specific point. "
                "CRITICAL RULES:\n"
                "1. Speak directly to the candidate (e.g., 'You mentioned...', 'How did you handle...').\n"
                "2. Never refer to the candidate in the third person or say 'Here is a follow-up question'.\n"
                "3. Do not ask them to write code or syntax blocks. Keep it conceptual.\n"
                "4. Output ONLY the direct question statement. No preamble, no meta-commentary."
            )
            next_depth = current_depth + 1
        else:
            system_instruction = (
                "You are an elite technical interviewer conducting an oral microphone interview. "
                "You have finished drilling down into this topic. Pivot completely away to a new listed resume skill. "
                "Ask ONE fresh technical question targeting a different project, language, or concept.\n"
                "CRITICAL RULES:\n"
                "1. Speak directly to the candidate (e.g., 'Looking at your project...').\n"
                "2. Do not say 'Pivoting to a new topic' or refer to the candidate as a third person.\n"
                "3. Do not ask them to write code or syntax blocks.\n"
                "4. Output ONLY the direct question statement. No intro, no commentary."
            )
            next_depth = 0 # Hard reset depth array counters back to zero

        # Run the blazing fast Groq compilation step for pure raw text strings
        completion = groq_client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": f"Interview History Streams:\n{formatted_history}"}
            ],
            temperature=0.4
        )
        
        generated_question = completion.choices[0].message.content.strip()
        
        # Seamlessly return our bulletproof, mathematically computed state object
        return {
            "drill_depth": next_depth,
            "next_question": generated_question,
            "is_complete": False
        }
        
    except Exception as e:
        print(f"❌ State Turn Error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

# ─── ENDPOINT 4: GROQ EVALUATOR MAPPING ENGINE (Evaluation Matrix) ───
@app.post("/api/v1/evaluate-assessment")
async def evaluate_assessment(payload: dict):
    history = payload.get("history", [])
    try:
        interview_history = ""
        for entry in history:
            role = "INTERVIEWER" if entry['role'] == 'assistant' else "CANDIDATE"
            interview_history += f"{role}: {entry['text']}\n"
            
        evaluation_prompt = f"You are a senior engineering manager. Review this technical interview log and evaluate the candidate on accuracy, depth, and communication using structured markdown headings. You MUST include an overall numeric score string formatted exactly like '### 📊 Overall Score: [Value]/100' somewhere in your report.\n\nLog:\n{interview_history}"
        
        completion = groq_client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[
                {"role": "user", "content": evaluation_prompt}
            ],
            temperature=0.3
        )
        report_text = completion.choices[0].message.content.strip()

        # Parse numeric score out of Groq text block payload safely
        parsed_score = 75 
        try:
            if "Overall Score:" in report_text:
                score_part = report_text.split("Overall Score:")[1].strip()
                raw_num = "".join([c for c in score_part.split("/")[0] if c.isdigit()])
                if raw_num: parsed_score = int(raw_num)
        except Exception as parse_err:
            print(f"⚠️ Fallback activated: {parse_err}")

        return {"evaluation": report_text, "score": parsed_score}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
if __name__ == "__main__":
    import uvicorn
    # Koyeb passes the port dynamically via environment variables
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run("main:app", host="0.0.0.0", port=port)