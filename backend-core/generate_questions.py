import os
from google import genai

def generate_interview_questions(pdf_path):
    # Initialize the client (it automatically looks for the GEMINI_API_KEY environment variable)
    client = genai.Client()
    
    print(f"Uploading '{pdf_path}' directly to Gemini for visual analysis...")
    
    # 1. Upload the raw PDF file to Google's file cloud
    uploaded_file = client.files.upload(file=pdf_path)
    print(f"File uploaded successfully. Storage URI: {uploaded_file.uri}")
    
    # 2. Craft a powerhouse prompt to act as an interviewer
    prompt = """
    You are an expert technical interviewer. Analyze the uploaded resume PDF. 
    Carefully read its layout, paying close attention to sidebars, core skills, and listed projects.
    
    Based ONLY on the actual content of the resume, generate exactly 5 technical interview questions.
    - The questions must be tailored specifically to their stated projects, tech stack, and background.
    - Do not ask generic or cliché questions (like "What are your strengths?").
    - Make them sound like an actual interviewer diving deep into their engineering choices.
    
    Output the result as a clean, numbered list.
    """
    
    print("\nGemini is reviewing the document layout and generating custom questions...")
    
    # 3. Request generation (gemini-2.5-flash natively handles file uploads seamlessly)
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[uploaded_file, prompt]
    )
    
    # 4. Clean up: Delete the file from cloud storage after we get our answer
    print("Cleaning up uploaded cloud file...")
    client.files.delete(name=uploaded_file.name)
    
    return response.text

if __name__ == "__main__":
    file_path = "sample_resume.pdf"  # Make sure this matches your resume file name!
    
    # Check if the user forgot to set the environment variable
    if not os.environ.get("GEMINI_API_KEY"):
        print("❌ Error: Please set your GEMINI_API_KEY environment variable in your terminal first!")
    else:
        try:
            questions = generate_interview_questions(file_path)
            print("\n==========================================")
            print("🚀 AI-GENERATED INTERVIEW QUESTIONS")
            print("==========================================")
            print(questions)
            print("==========================================")
        except Exception as e:
            print(f"❌ An error occurred: {e}")