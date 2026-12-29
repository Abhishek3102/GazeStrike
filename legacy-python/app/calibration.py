import cv2
import dlib
import numpy as np
from sklearn.preprocessing import PolynomialFeatures
from sklearn.linear_model import LinearRegression
import pyautogui
import time
import joblib
import os

# --- Configuration ---
DLIB_PREDICTOR_PATH = "../models/shape_predictor_68_face_landmarks.dat"
WEBCAM_ID = 0

DEBUG_PUPIL_DETECTION = True
DRAW_FACE_BOX = True
DRAW_ALL_LANDMARKS = False

LEFT_EYE_INDICES = list(range(36, 42))
RIGHT_EYE_INDICES = list(range(42, 48))

PUPIL_THRESHOLD_VALUE = 55
MIN_PUPIL_AREA = 30
MAX_PUPIL_AREA = 900
PUPIL_CIRCULARITY_MIN = 0.6

CALIBRATION_POINTS_SCREEN = [
    (0.1, 0.1), (0.5, 0.1), (0.9, 0.1),
    (0.1, 0.5), (0.5, 0.5), (0.9, 0.5),
    (0.1, 0.9), (0.5, 0.9), (0.9, 0.9)
]
CALIBRATION_POINT_RADIUS = 20
CALIBRATION_SAMPLES_PER_POINT = 60
CALIBRATION_INSTRUCTION_DELAY = 2

# --- Initialization ---
SCREEN_WIDTH, SCREEN_HEIGHT = pyautogui.size()
STATE = "STARTING"
calibration_data = []
calibration_point_index = 0
sample_count = 0
poly_features = PolynomialFeatures(degree=2)
gaze_model_x, gaze_model_y = None, None

print("Loading Dlib models...")
try:
    detector = dlib.get_frontal_face_detector()
    predictor = dlib.shape_predictor(DLIB_PREDICTOR_PATH)
except RuntimeError as e:
    print(f"ERROR: Failed to load Dlib model from {DLIB_PREDICTOR_PATH}")
    print(e)
    exit()

print("Opening Webcam...")
cap = cv2.VideoCapture(WEBCAM_ID)
if not cap.isOpened():
    print(f"ERROR: Cannot open webcam ID {WEBCAM_ID}")
    exit()
print(f"Screen Resolution: {SCREEN_WIDTH}x{SCREEN_HEIGHT}")

# --- Try loading saved models ---
if os.path.exists("gaze_model_x.pkl") and os.path.exists("gaze_model_y.pkl"):
    gaze_model_x = joblib.load("gaze_model_x.pkl")
    gaze_model_y = joblib.load("gaze_model_y.pkl")
    STATE = "TRACKING"
    print("✅ Loaded saved gaze models. Skipping calibration.")
else:
    print("ℹ️ No saved gaze models found. Press 'c' to calibrate.")

# --- Helper Functions ---
def get_eye_region(landmarks, frame, eye_indices):
    points = np.array([(landmarks.part(i).x, landmarks.part(i).y) for i in eye_indices], dtype=np.int32)
    x, y, w, h = cv2.boundingRect(points)
    margin_x, margin_y = int(w * 0.3), int(h * 0.5)
    x, y = max(0, x - margin_x), max(0, y - margin_y)
    w, h = w + 2 * margin_x, h + 2 * margin_y
    frame_h, frame_w = frame.shape[:2]
    x_end, y_end = min(frame_w, x + w), min(frame_h, y + h)
    eye_frame = frame[y:y_end, x:x_end]
    origin = (x, y)
    return eye_frame, origin, points - origin

def find_pupil_center(eye_frame_gray, window_name="Debug Eye"):
    if eye_frame_gray is None or eye_frame_gray.size == 0:
        return None
    blurred = cv2.GaussianBlur(eye_frame_gray, (7, 7), 0)
    _, thresholded = cv2.threshold(blurred, PUPIL_THRESHOLD_VALUE, 255, cv2.THRESH_BINARY_INV)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    morphed = cv2.morphologyEx(thresholded, cv2.MORPH_OPEN, kernel, iterations=1)
    morphed = cv2.morphologyEx(morphed, cv2.MORPH_CLOSE, kernel, iterations=1)
    contours, _ = cv2.findContours(morphed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best_pupil_contour, max_circularity, center = None, 0, None

    debug_frame = cv2.cvtColor(eye_frame_gray, cv2.COLOR_GRAY2BGR) if DEBUG_PUPIL_DETECTION else None
    for contour in contours:
        area = cv2.contourArea(contour)
        if not (MIN_PUPIL_AREA < area < MAX_PUPIL_AREA): continue
        perimeter = cv2.arcLength(contour, True)
        if perimeter == 0: continue
        circularity = 4 * np.pi * (area / (perimeter * perimeter))
        if circularity < PUPIL_CIRCULARITY_MIN: continue
        M = cv2.moments(contour)
        if M['m00'] == 0: continue
        c = (int(M['m10'] / M['m00']), int(M['m01'] / M['m00']))
        h, w = eye_frame_gray.shape
        if not (w*0.15 < c[0] < w*0.85 and h*0.15 < c[1] < h*0.85): continue
        if circularity > max_circularity:
            max_circularity = circularity
            best_pupil_contour, center = contour, c

    if DEBUG_PUPIL_DETECTION:
        if best_pupil_contour is not None:
            cv2.drawContours(debug_frame, [best_pupil_contour], -1, (0, 255, 0), 1)
            cv2.circle(debug_frame, center, 2, (0, 255, 0), -1)
        h, w = eye_frame_gray.shape
        combined_debug = np.zeros((h, w * 3, 3), dtype=np.uint8)
        combined_debug[:, 0:w] = cv2.cvtColor(eye_frame_gray, cv2.COLOR_GRAY2BGR)
        combined_debug[:, w:w * 2] = cv2.cvtColor(morphed, cv2.COLOR_GRAY2BGR)
        combined_debug[:, w * 2:w * 3] = debug_frame
        cv2.imshow(window_name, cv2.resize(combined_debug, (w*3//2, h//2)))
    return center

def get_relative_pupil_pos(pupil_center, eye_width, eye_height):
    if pupil_center is None or eye_width == 0 or eye_height == 0:
        return None
    return ((pupil_center[0] - eye_width/2) / eye_width,
            (pupil_center[1] - eye_height/2) / eye_height)

def get_combined_relative_pos(landmarks, frame):
    left_eye, left_origin, _ = get_eye_region(landmarks, frame, LEFT_EYE_INDICES)
    right_eye, right_origin, _ = get_eye_region(landmarks, frame, RIGHT_EYE_INDICES)
    left_rel, right_rel = None, None
    left_abs, right_abs = None, None

    if left_eye is not None:
        left_gray = cv2.cvtColor(left_eye, cv2.COLOR_BGR2GRAY)
        center = find_pupil_center(left_gray, "Left Eye")
        if center:
            h, w = left_eye.shape[:2]
            left_rel = get_relative_pupil_pos(center, w, h)
            left_abs = (center[0] + left_origin[0], center[1] + left_origin[1])
    if right_eye is not None:
        right_gray = cv2.cvtColor(right_eye, cv2.COLOR_BGR2GRAY)
        center = find_pupil_center(right_gray, "Right Eye")
        if center:
            h, w = right_eye.shape[:2]
            right_rel = get_relative_pupil_pos(center, w, h)
            right_abs = (center[0] + right_origin[0], center[1] + right_origin[1])

    if left_rel and right_rel:
        combined = ((left_rel[0] + right_rel[0]) / 2, (left_rel[1] + right_rel[1]) / 2)
    else:
        combined = left_rel or right_rel
    return combined, left_abs, right_abs

def train_gaze_model(calibration_data):
    valid_data = [d for d in calibration_data if d[0] is not None]
    if len(valid_data) < 20:
        print("ERROR: Not enough calibration data.")
        return None, None, "FAILED"
    rel_pos = np.array([d[0] for d in valid_data])
    screen_pos = np.array([d[1] for d in valid_data])
    X_poly = poly_features.fit_transform(rel_pos)
    model_x, model_y = LinearRegression(), LinearRegression()
    model_x.fit(X_poly, screen_pos[:, 0])
    model_y.fit(X_poly, screen_pos[:, 1])
    joblib.dump(model_x, "gaze_model_x.pkl")
    joblib.dump(model_y, "gaze_model_y.pkl")
    print("✅ Gaze models saved as 'gaze_model_x.pkl' and 'gaze_model_y.pkl'")
    return model_x, model_y, "TRACKING"

def predict_gaze(pos, model_x, model_y):
    if pos is None or model_x is None or model_y is None:
        return None
    poly = poly_features.transform(np.array([pos]))
    x = np.clip(model_x.predict(poly)[0], 0, SCREEN_WIDTH)
    y = np.clip(model_y.predict(poly)[0], 0, SCREEN_HEIGHT)
    return int(x), int(y)

# --- Main Loop ---
print("\nStarting Gaze Tracker...\nPress 'c' to start calibration, 'q' to quit.")
frame_count = 0

while True:
    ret, frame = cap.read()
    if not ret: break
    frame = cv2.flip(frame, 1)
    display_frame = frame.copy()
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    faces = detector(gray)

    combined_rel, left_abs, right_abs = None, None, None
    if len(faces) > 0:
        face = faces[0]
        if DRAW_FACE_BOX:
            cv2.rectangle(display_frame, (face.left(), face.top()), (face.right(), face.bottom()), (0, 0, 255), 1)
        landmarks = predictor(gray, face)
        if DRAW_ALL_LANDMARKS:
            for n in range(68):
                cv2.circle(display_frame, (landmarks.part(n).x, landmarks.part(n).y), 1, (255, 255, 0), -1)
        combined_rel, left_abs, right_abs = get_combined_relative_pos(landmarks, frame)
        if left_abs: cv2.circle(display_frame, left_abs, 5, (0, 255, 0), 1)
        if right_abs: cv2.circle(display_frame, right_abs, 5, (0, 255, 0), 1)

    if STATE == "STARTING":
        cv2.putText(display_frame, "Press 'c' to calibrate", (50, 50), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 255), 2)

    elif STATE == "CALIBRATING":
        target_frac = CALIBRATION_POINTS_SCREEN[calibration_point_index]
        target_px = (int(target_frac[0] * SCREEN_WIDTH), int(target_frac[1] * SCREEN_HEIGHT))
        cv2.circle(display_frame, target_px, CALIBRATION_POINT_RADIUS, (0, 0, 255), -1)
        cv2.putText(display_frame, f"Look at dot ({calibration_point_index + 1}/{len(CALIBRATION_POINTS_SCREEN)})",
                    (50, 50), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        if combined_rel is not None and time.time() > start_time + CALIBRATION_INSTRUCTION_DELAY:
            calibration_data.append((combined_rel, target_px))
            sample_count += 1
            if sample_count >= CALIBRATION_SAMPLES_PER_POINT:
                calibration_point_index += 1
                sample_count = 0
                if calibration_point_index >= len(CALIBRATION_POINTS_SCREEN):
                    print("Calibration complete. Training model...")
                    gaze_model_x, gaze_model_y, STATE = train_gaze_model(calibration_data)
                else:
                    start_time = time.time()
        else:
            cv2.putText(display_frame, "Prepare...", (50, 90), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 0, 0), 2)

    elif STATE == "TRACKING":
        cv2.putText(display_frame, "TRACKING", (50, 50), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 0), 2)
        cv2.putText(display_frame, "Press 'c' to recalibrate", (50, 90), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        if combined_rel is not None:
            gaze = predict_gaze(combined_rel, gaze_model_x, gaze_model_y)
            if gaze:
                cv2.circle(display_frame, gaze, 15, (255, 0, 255), 2)
                cv2.putText(display_frame, f"Gaze: {gaze}", (50, 130), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 0), 2)
        else:
            cv2.putText(display_frame, "Tracking Lost", (50, 130), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)

    cv2.imshow("Gaze Tracking", display_frame)
    key = cv2.waitKey(1) & 0xFF
    if key == ord('q'):
        break
    elif key == ord('c') and STATE != "CALIBRATING":
        print("\n--- Starting Calibration ---")
        STATE = "CALIBRATING"
        calibration_data, sample_count, calibration_point_index = [], 0, 0
        start_time = time.time()

cap.release()
cv2.destroyAllWindows()
if DEBUG_PUPIL_DETECTION:
    cv2.destroyWindow("Left Eye")
    cv2.destroyWindow("Right Eye")
print("Gaze Tracker Exited.")
