"""
PilotSight - EyeBall Gaze Tracking and Simulated Shooting
----------------------------------------------
- Splash/Loading screen before webcam starts
- Auto-fire when gaze hits targets (with cooldown + rapid-fire)
- Gradient background, animated crosshair, target textures
- Audio + particle hit feedback
- Logs gaze data and hits
"""

import cv2
import dlib
import numpy as np
import joblib
import pygame
import time
import csv
import os
from sklearn.preprocessing import PolynomialFeatures
import pyautogui
import random
import sys

# ---------------- CONFIG ----------------
DLIB_PREDICTOR_PATH = "../models/shape_predictor_68_face_landmarks.dat"
MODEL_X_PATH = "../models/gaze_model_x.pkl"
MODEL_Y_PATH = "../models/gaze_model_y.pkl"

WEBCAM_ID = 0

SIM_WIDTH, SIM_HEIGHT = 1280, 720
TARGET_RADIUS = 70 
MAX_TARGETS = 5
TARGET_SPAWN_INTERVAL = 2.0
HIT_COOLDOWN = 0.3
LOG_FILE = "gaze_sim_log.csv"

LEFT_EYE_INDICES = list(range(36, 42))
RIGHT_EYE_INDICES = list(range(42, 48))

# ---------------- UTILITIES ----------------
def map_screen_to_sim(screen_pt, screen_w, screen_h, sim_w, sim_h):
    x = int(screen_pt[0] / screen_w * sim_w)
    y = int(screen_pt[1] / screen_h * sim_h)
    return (x, y)

def get_eye_region(landmarks, frame, eye_indices):
    pts = np.array([(landmarks.part(i).x, landmarks.part(i).y) for i in eye_indices], dtype=np.int32)
    x, y, w, h = cv2.boundingRect(pts)
    margin_x, margin_y = int(w*0.25), int(h*0.45)
    x, y = max(0, x - margin_x), max(0, y - margin_y)
    x2, y2 = min(frame.shape[1], x + w + 2*margin_x), min(frame.shape[0], y + h + 2*margin_y)
    eye_frame = frame[y:y2, x:x2]
    return eye_frame, (x, y)

def find_pupil_center_simple(eye_gray):
    if eye_gray is None or eye_gray.size==0:
        return None
    blurred = cv2.GaussianBlur(eye_gray, (7,7), 0)
    _, th = cv2.threshold(blurred, 60, 255, cv2.THRESH_BINARY_INV)
    contours, _ = cv2.findContours(th, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best, best_area = None, 0
    for c in contours:
        a = cv2.contourArea(c)
        if 20 < a < 2000:
            M = cv2.moments(c)
            if M['m00'] != 0:
                cx, cy = int(M['m10']/M['m00']), int(M['m01']/M['m00'])
                if a > best_area:
                    best_area, best = a, (cx, cy)
    return best

def get_combined_rel_pos(landmarks, frame):
    left_frame, _ = get_eye_region(landmarks, frame, LEFT_EYE_INDICES)
    right_frame, _ = get_eye_region(landmarks, frame, RIGHT_EYE_INDICES)
    left_rel = right_rel = None
    if left_frame is not None and left_frame.size>0:
        c = find_pupil_center_simple(cv2.cvtColor(left_frame, cv2.COLOR_BGR2GRAY))
        if c:
            h,w = left_frame.shape[:2]
            left_rel = ((c[0]-w/2)/w, (c[1]-h/2)/h)
    if right_frame is not None and right_frame.size>0:
        c = find_pupil_center_simple(cv2.cvtColor(right_frame, cv2.COLOR_BGR2GRAY))
        if c:
            h,w = right_frame.shape[:2]
            right_rel = ((c[0]-w/2)/w, (c[1]-h/2)/h)
    if left_rel and right_rel:
        return ((left_rel[0]+right_rel[0])/2, (left_rel[1]+right_rel[1])/2)
    return left_rel or right_rel

# ---------------- LOAD MODELS ----------------
if not os.path.exists(MODEL_X_PATH) or not os.path.exists(MODEL_Y_PATH):
    raise SystemExit("⚠️ Gaze models not found. Run calibration first.")

if not os.path.exists(DLIB_PREDICTOR_PATH):
    raise SystemExit(f"⚠️ dlib predictor not found: {DLIB_PREDICTOR_PATH}")

gaze_model_x = joblib.load(MODEL_X_PATH)
gaze_model_y = joblib.load(MODEL_Y_PATH)
detector = dlib.get_frontal_face_detector()
predictor = dlib.shape_predictor(DLIB_PREDICTOR_PATH)
poly = PolynomialFeatures(degree=2)
SCREEN_W, SCREEN_H = pyautogui.size()

# ---------------- PYGAME SETUP ----------------
pygame.init()
pygame.mixer.init()
screen = pygame.display.set_mode((SIM_WIDTH, SIM_HEIGHT))
pygame.display.set_caption("🧑‍✈️PilotSight - EyeBall Gaze Tracking and Simulated Shooting")
font = pygame.font.SysFont("Segoe UI", 28)
title_font = pygame.font.SysFont("Segoe UI", 64, bold=True)
small_font = pygame.font.SysFont("Segoe UI", 20)

# Sound & image assets
try:
    hit_sound = pygame.mixer.Sound("../sound/machine-gun-01.wav")
except:
    hit_sound = None
try:
    target_img = pygame.image.load("../images/person5.png")
    target_img = pygame.transform.scale(target_img, (70, 70))
except:
    target_img = None

try:
    target_img2 = pygame.image.load("../images/person3.png")
    target_img2 = pygame.transform.scale(target_img2, (70, 70))
except:
    target_img2 = None

try:
    target_img2 = pygame.image.load("../images/vivek.png")
    target_img2 = pygame.transform.scale(target_img2, (70, 70))
except:
    target_img2 = None

# ---------------- SPLASH / LOADING SCREEN ----------------
def splash_screen():
    fade = 0
    clock = pygame.time.Clock()
    button_rect = pygame.Rect(SIM_WIDTH//2-130, SIM_HEIGHT//2+100, 260, 60)

    while True:
        screen.fill((0,0,0))
        # Gradient background
        for y in range(SIM_HEIGHT):
            color = (10, 10+int(y*0.1), 30+int(y*0.15))
            pygame.draw.line(screen, color, (0,y), (SIM_WIDTH,y))

        # Fade-in title
        if fade < 255:
            fade += 3
        title_surface = title_font.render("PilotSight ", True, (255,255,255))
        title_surface.set_alpha(fade)
        sub_surface1 = font.render(" EyeBall Gaze Tracking and Simulated Shooting", True, (180,220,255))
        sub_surface1.set_alpha(fade)
        sub_surface = font.render("Designed to assist pilots in enhancing targeting accuracy .", True, (180,220,255))
        sub_surface.set_alpha(fade)
        sub_surface2 = font.render("during critical combat scenarios.", True, (180,220,255))
        sub_surface2.set_alpha(fade)

        screen.blit(title_surface, (SIM_WIDTH//2 - title_surface.get_width()//2, SIM_HEIGHT//2 - 150))
        screen.blit(sub_surface1, (SIM_WIDTH//2 - sub_surface.get_width()//2, SIM_HEIGHT//2 - 90 + 30))  
        screen.blit(sub_surface, (SIM_WIDTH//2 - sub_surface.get_width()//2, SIM_HEIGHT//2 - 90 + 60))  
        screen.blit(sub_surface2, (SIM_WIDTH//2 - sub_surface.get_width()//2, SIM_HEIGHT//2 - 90 + 90))  

        # Start button
        mx, my = pygame.mouse.get_pos()
        if button_rect.collidepoint(mx,my):
            pygame.draw.rect(screen,(0,200,200),button_rect,border_radius=15)
        else:
            pygame.draw.rect(screen,(0,150,255),button_rect,border_radius=15)
        text = font.render("Start Simulation", True, (255,255,255))
        screen.blit(text, (button_rect.centerx - text.get_width()//2, button_rect.centery - text.get_height()//2))

        # Footer
        foot = small_font.render("Developed by Abhishek Pandey |  © 2025 Pilot Sight", True, (180,180,180))
        screen.blit(foot, (SIM_WIDTH//2 - foot.get_width()//2, SIM_HEIGHT - 40))

        pygame.display.flip()
        clock.tick(60)

        for ev in pygame.event.get():
            if ev.type == pygame.QUIT:
                pygame.quit(); sys.exit()
            if ev.type == pygame.MOUSEBUTTONDOWN and button_rect.collidepoint(mx,my):
                # Fade-out transition
                for alpha in range(255, -1, -10):
                    fade_surface = pygame.Surface((SIM_WIDTH, SIM_HEIGHT))
                    fade_surface.fill((0,0,0))
                    fade_surface.set_alpha(255 - alpha)
                    screen.blit(fade_surface, (0,0))
                    pygame.display.flip()
                    clock.tick(30)
                return  

# ---------------- MAIN GAME ----------------
def run_simulator():
    cap = cv2.VideoCapture(WEBCAM_ID)
    if not cap.isOpened():
        raise SystemExit("Cannot open webcam")

    # Logging
    log_exists = os.path.exists(LOG_FILE)
    log_f = open(LOG_FILE,"a",newline="")
    log_writer = csv.writer(log_f)
    if not log_exists:
        log_writer.writerow(["timestamp","event","gaze_x","gaze_y","hit"])

    targets, particles = [], []
    last_spawn = time.time()
    score = shots = hits = 0
    tracker_ok = False
    crosshair_pulse = 0
    clock = pygame.time.Clock()

    def spawn_target():
        x = random.randint(100, SIM_WIDTH-100)
        y = random.randint(100, SIM_HEIGHT-100)
        vel = (random.uniform(-100,100), random.uniform(-70,70))  
        t_type = random.choice([1, 2])
        return {"pos":[x,y],"vel":vel,"radius":TARGET_RADIUS,"last_hit":0,"type":t_type}

    # --------- Game Loop ---------
    start_time = time.time()  
    GAME_DURATION = 60  
    while True:
        dt = clock.tick(60) / 1000
        for ev in pygame.event.get():
            if ev.type == pygame.QUIT:
                cap.release(); pygame.quit(); log_f.close(); sys.exit()
           
            if ev.type == pygame.KEYDOWN:
                if ev.key == pygame.K_q:
                    cap.release(); pygame.quit(); log_f.close(); sys.exit()
                elif ev.key == pygame.K_s:
                    pygame.image.save(screen, f"screenshot_{int(time.time())}.png")
                elif ev.key == pygame.K_r:
                    log_f.close()
                    run_simulator()

        if time.time() - start_time > GAME_DURATION:
            break

        # Spawn targets
        if time.time()-last_spawn>TARGET_SPAWN_INTERVAL and len(targets)<MAX_TARGETS:
            targets.append(spawn_target()); last_spawn=time.time()

        # Webcam & gaze
        ret, frame = cap.read()
        gaze_point=None
        if ret:
            frame=cv2.flip(frame,1)
            gray=cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces=detector(gray)
            rel=None
            if len(faces)>0:
                lm=predictor(gray,faces[0])
                rel=get_combined_rel_pos(lm,frame)
            if rel:
                rel_poly=poly.fit_transform([rel])
                pred_x=gaze_model_x.predict(rel_poly)[0]
                pred_y=gaze_model_y.predict(rel_poly)[0]
                pred_x=np.clip(pred_x,0,SCREEN_W)
                pred_y=np.clip(pred_y,0,SCREEN_H)
                gaze_point=map_screen_to_sim((pred_x,pred_y),SCREEN_W,SCREEN_H,SIM_WIDTH,SIM_HEIGHT)
                tracker_ok=True
            else:
                tracker_ok=False

        # Target motion
        for t in targets:
            t["pos"][0]+=t["vel"][0]*dt
            t["pos"][1]+=t["vel"][1]*dt
            if t["pos"][0]<50 or t["pos"][0]>SIM_WIDTH-50: t["vel"]=(-t["vel"][0],t["vel"][1])
            if t["pos"][1]<50 or t["pos"][1]>SIM_HEIGHT-50: t["vel"]=(t["vel"][0],-t["vel"][1])

        # Auto-fire
        if tracker_ok and gaze_point:
            fired = False  
            for t in targets[:]:
                dx=gaze_point[0]-t["pos"][0]
                dy=gaze_point[1]-t["pos"][1]
                d=np.hypot(dx,dy)
                if d<=t["radius"] and time.time()-t["last_hit"]>HIT_COOLDOWN:
                    t["last_hit"]=time.time()
                    hits+=1; shots+=1; score+=100
                    log_writer.writerow([time.time(),"auto_fire",gaze_point[0],gaze_point[1],1])
                    if hit_sound: hit_sound.play()
                    for _ in range(15):
                        particles.append({"pos":t["pos"][:],"vel":[random.uniform(-5,5),random.uniform(-5,5)],"ttl":20})
                    targets.remove(t)
                    fired = True
    
            if not fired:
                shots += 1
                log_writer.writerow([time.time(),"auto_fire_miss", gaze_point[0], gaze_point[1], 0])

        # Update particles
        for p in particles:
            p["pos"][0]+=p["vel"][0]
            p["pos"][1]+=p["vel"][1]
            p["ttl"]-=1
        particles=[p for p in particles if p["ttl"]>0]

        # Draw gradient bg
        for y in range(SIM_HEIGHT):
            color=(int(10+y*0.04),int(10+y*0.1),int(40+y*0.12))
            pygame.draw.line(screen,color,(0,y),(SIM_WIDTH,y))

        # Draw targets
        for t in targets:
            if t["type"] == 1 and target_img:
                rect = target_img.get_rect(center=(int(t["pos"][0]), int(t["pos"][1])))
                screen.blit(target_img, rect)
                pygame.draw.circle(screen,(255,255,0),(int(t["pos"][0]),int(t["pos"][1])),t["radius"],2)
            elif t["type"] == 2 and target_img2:
                rect = target_img2.get_rect(center=(int(t["pos"][0]), int(t["pos"][1])))
                screen.blit(target_img2, rect)
                pygame.draw.circle(screen,(0,255,255),(int(t["pos"][0]),int(t["pos"][1])),t["radius"],2)

        # Particles
        for p in particles:
            pygame.draw.circle(screen,(255,255,255),(int(p["pos"][0]),int(p["pos"][1])),3)

        # Crosshair
        if gaze_point:
            x,y=gaze_point
            crosshair_pulse += dt*5
            pulse_radius = 15 + 5*np.sin(crosshair_pulse)
            color = (0,255,0) if tracker_ok else (255,0,0)
            if any(np.hypot(x-t["pos"][0],y-t["pos"][1])<=t["radius"] for t in targets):
                color=(0,255,255)
            pygame.draw.circle(screen,color,(int(x),int(y)),int(pulse_radius),3)
            pygame.draw.line(screen,color,(x-20,y),(x+20,y),2)
            pygame.draw.line(screen,color,(x,y-20),(x,y+20),2)

        # HUD
        hud = pygame.Surface((SIM_WIDTH,40)); hud.set_alpha(180); hud.fill((0,0,0))
        screen.blit(hud,(0,0))
        text=f"Score: {score}  |  Hits: {hits}  |  Shots: {shots}"
        screen.blit(font.render(text,True,(255,255,255)),(10,8))
        pygame.display.flip()

    # End-game analysis screen
    misses = shots - hits
    analysis_screen = True
    while analysis_screen:
        screen.fill((20,20,40))
        result_text1 = title_font.render("Simulation Over", True, (255,255,255))
        result_text2 = font.render(f"Total Shots: {shots}", True, (200,200,200))
        result_text3 = font.render(f"Hits: {hits}", True, (0,255,0))
        result_text4 = font.render(f"Missed: {misses}", True, (255,100,100))
        tip_text = small_font.render("Press R to Restart  |  Q to Quit", True, (180,180,180))

        screen.blit(result_text2, (SIM_WIDTH//2 - result_text2.get_width()//2, SIM_HEIGHT//2 - 60))
        screen.blit(result_text3, (SIM_WIDTH//2 - result_text3.get_width()//2, SIM_HEIGHT//2 - 20))
        screen.blit(result_text4, (SIM_WIDTH//2 - result_text4.get_width()//2, SIM_HEIGHT//2 + 20))
        screen.blit(tip_text, (SIM_WIDTH//2 - tip_text.get_width()//2, SIM_HEIGHT//2 + 100))

        pygame.display.flip()

        for ev in pygame.event.get():
            if ev.type == pygame.QUIT:
                cap.release(); pygame.quit(); log_f.close(); sys.exit()
            if ev.type == pygame.KEYDOWN:
                if ev.key == pygame.K_q:
                    cap.release(); pygame.quit(); log_f.close(); sys.exit()
                elif ev.key == pygame.K_r:
                    analysis_screen = False
                    log_f.close()
                    run_simulator()

# ---------------- RUN ----------------
if __name__ == "__main__":
    splash_screen()
    run_simulator()

