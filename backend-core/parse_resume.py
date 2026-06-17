import pdfplumber

def detect_and_extract_text(pdf_path):
    print(f"Analyzing layout for: {pdf_path}...")
    full_text = ""
    
    with pdfplumber.open(pdf_path) as pdf:
        for index, page in enumerate(pdf.pages):
            # 1. Get the dynamic, real boundaries of the page
            # x0 = left, y0 = top, x1 = right, y1 = bottom
            x0, y0, x1, y1 = page.bbox
            
            width = x1 - x0
            middle = x0 + (width / 2)
            
            # Count how many words cross or start near the center line
            words = page.extract_words()
            mid_lane_start = x0 + (width * 0.45)
            mid_lane_end = x0 + (width * 0.55)
            words_in_middle = [w for w in words if w['x0'] > mid_lane_start and w['x1'] < mid_lane_end]
            
            if len(words_in_middle) < 8 and len(words) > 20:
                print(f"-> Page {index + 1}: Detected 2-COLUMN layout. Applying dynamic 35% crop split.")
                
                # Instead of 50/50, we split at 35% of the width
                split_point = x0 + (width * 0.40)  # 40% to give more room for the left column
                
                # Left column takes 0% to 40%
                left_bbox = (x0, y0, split_point, y1)
                # Right column takes 40% to 100%
                right_bbox = (split_point, y0, x1, y1)
                
                left_text = page.crop(left_bbox).extract_text() or ""
                right_text = page.crop(right_bbox).extract_text() or ""
                
                page_text = f"--- Page {index + 1} (Left) ---\n{left_text}\n\n--- Page {index + 1} (Right) ---\n{right_text}\n"
                
            full_text += page_text
            
    return full_text

if __name__ == "__main__":
    file_path = "sample_resume.pdf"
    
    try:
        clean_text = detect_and_extract_text(file_path)
        print("\n=== FINAL SMART PARSED TEXT ===\n")
        print(clean_text)
        print("================================")
    except FileNotFoundError:
        print(f"Error: Could not find '{file_path}'")