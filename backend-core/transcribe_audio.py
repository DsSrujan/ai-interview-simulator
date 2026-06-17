import os
from google import genai

def transcribe_voice_answer(audio_path):
    # Initialize the client
    client = genai.Client()
    
    print(f"Uploading '{audio_path}' to Gemini for audio processing...")
    
    # 1. Upload the raw audio file to Google's file cloud
    uploaded_audio = client.files.upload(file=audio_path)
    print(f"Audio uploaded successfully. Storage URI: {uploaded_audio.uri}")
    
    # 2. Tell the model exactly what to do with the audio
    prompt = """
    Listen to this audio file carefully. 
    Transcribe exactly what the person is saying word-for-word. 
    Do not add any commentary, just return the text transcript.
    """
    
    print("\nGemini is listening to your audio and transcribing...")
    
    # 3. Request generation using the fast flash model
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[uploaded_audio, prompt]
    )
    
    # 4. Clean up: Delete the audio file from cloud storage
    print("Cleaning up uploaded cloud file...")
    client.files.delete(name=uploaded_audio.name)
    
    return response.text

if __name__ == "__main__":
    # Make sure this matches your actual audio file name and extension!
    file_path = "sample_answer.m4a"  
    
    if not os.environ.get("GEMINI_API_KEY"):
        print("❌ Error: Please set your GEMINI_API_KEY environment variable first!")
    else:
        try:
            transcript = transcribe_voice_answer(file_path)
            print("\n==========================================")
            print("🎙️ YOUR AUDIO TRANSCRIPTION")
            print("==========================================")
            print(transcript.strip())
            print("==========================================")
        except Exception as e:
            print(f"❌ An error occurred: {e}")