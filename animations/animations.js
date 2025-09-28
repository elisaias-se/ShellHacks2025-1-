class SpriteAnimator {
  constructor(imagePath, spriteWidth, spriteHeight, cols = 4, rows = 3) {
    this.image = new Image();
    this.image.src = imagePath;
    this.spriteWidth = spriteWidth;
    this.spriteHeight = spriteHeight;
    this.cols = cols;
    this.rows = rows;
    this.totalFrames = cols * rows;
    this.currentFrame = 0;
    this.frameTime = 0;
    this.frameDelay = 150; // milliseconds per frame
    this.isLoaded = false;
    this.direction = 'right'; // 'left', 'right'
    this.state = 'idle'; // 'idle', 'running', 'attacking'

    this.image.onload = () => {
      this.isLoaded = true;
      this.actualSpriteWidth = this.image.width / this.cols;
      this.actualSpriteHeight = this.image.height / this.rows;
      console.log(`Sprite loaded: ${imagePath}, size: ${this.image.width}x${this.image.height}, sprite size: ${this.actualSpriteWidth}x${this.actualSpriteHeight}`);
    };

    this.image.onerror = () => {
      console.error(`Failed to load sprite image: ${imagePath}`);
      this.isLoaded = false;
    };

    // Animation states mapped to sprite sheet rows (4x3 grid)
    // Row 0: Idle, Row 1: Running, Row 2: Attacking
    this.animations = {
      idle: { row: 0, frames: 4 },
      running: { row: 1, frames: 4 },
      attacking: { row: 2, frames: 4 }
    };
  }

  update(deltaTime, playerState = {}) {
    if (!this.isLoaded) return;

    // Update animation state based on player state
    this.updateAnimationState(playerState);

    this.frameTime += deltaTime * 1000; // convert to milliseconds

    if (this.frameTime >= this.frameDelay) {
      const currentAnimation = this.animations[this.state];
      this.currentFrame = (this.currentFrame + 1) % currentAnimation.frames;
      this.frameTime = 0;
    }
  }

  updateAnimationState(playerState) {
    const { vx = 0, vy = 0, onGround = true, attacking = false } = playerState;

    // Priority: attacking > running > idle
    if (attacking) {
      // Only switch to attacking if not already attacking (to complete the animation)
      if (this.state !== 'attacking') {
        this.state = 'attacking';
        this.currentFrame = 0; // Reset to first frame of attack
        this.frameTime = 0;
      }
    } else if (Math.abs(vx) > 0 && onGround) {
      this.state = 'running';
      this.direction = vx > 0 ? 'right' : 'left';
    } else {
      this.state = 'idle';
    }
  }

  draw(ctx, x, y, width = this.spriteWidth, height = this.spriteHeight) {
    if (!this.isLoaded) {
      // Fallback to colored rectangle if sprite not loaded
      console.log(`Sprite not loaded, using fallback for position: ${x}, ${y}`);
      ctx.fillStyle = '#ff6b6b';
      ctx.fillRect(x, y, width, height);
      return;
    }

    const currentAnimation = this.animations[this.state];
    const row = currentAnimation.row;
    const col = this.currentFrame;

    const sourceX = col * this.actualSpriteWidth;
    const sourceY = row * this.actualSpriteHeight;

    ctx.save();

    // Center the larger sprite on the smaller collision box and shift up
    const offsetX = (width - 28) / 2; // 28 is PLAYER_W
    const offsetY = (height - 40) / 2 + 20; // 40 is PLAYER_H, +20 shifts sprite up
    const centeredX = x - offsetX;
    const centeredY = y - offsetY;

    // Flip sprite horizontally if facing left
    if (this.direction === 'left') {
      ctx.scale(-1, 1);
      ctx.drawImage(
        this.image,
        sourceX, sourceY,
        this.actualSpriteWidth, this.actualSpriteHeight,
        -centeredX - width, centeredY,
        width, height
      );
    } else {
      ctx.drawImage(
        this.image,
        sourceX, sourceY,
        this.actualSpriteWidth, this.actualSpriteHeight,
        centeredX, centeredY,
        width, height
      );
    }

    ctx.restore();
  }

  // Method to set custom animation speed
  setFrameDelay(delay) {
    this.frameDelay = delay;
  }

  // Method to get current frame info
  getCurrentFrame() {
    return {
      frame: this.currentFrame,
      state: this.state,
      direction: this.direction
    };
  }

  // Method to manually set animation state
  setState(state, direction = null) {
    if (this.animations[state]) {
      this.state = state;
      if (direction) this.direction = direction;
      this.currentFrame = 0; // Reset frame when changing state
    }
  }

  // Method to trigger attack animation
  attack() {
    this.setState('attacking');
  }
}

// Factory function to create sprite animators for players
function createPlayerAnimator() {
  return new SpriteAnimator(
    '/assets/main_character_sprite_animation_sheet.png',
    120, // sprite width - much larger than collision box (28px)
    160, // sprite height - much larger than collision box (40px)
    4,   // 4 columns
    3    // 3 rows
  );
}

// Factory function to create sprite animators for sword skeleton mobs
function createSwordSkeletonAnimator() {
  const animator = new SpriteAnimator(
    '/assets/sword_skeleton_mob.png',
    100, // sprite width
    160, // sprite height
    3,   // 3 columns
    2    // 3 rows
  );

  // Override animation states for 3x3 grid
  // Row 0: Idle (3 frames), Row 1: Running (3 frames), Row 2: Attacking (3 frames)
  animator.animations = {
    idle: { row: 0, frames: 3 },
    running: { row: 1, frames: 3 },
    attacking: { row: 2, frames: 3 }
  };

  return animator;
}

// Factory function to create sprite animators for pistol skeleton mobs
function createPistolSkeletonAnimator() {
  const animator = new SpriteAnimator(
    '/assets/pistol_skeleton_mob.png',
    90, // sprite width
    160, // sprite height
    3,   // 3 columns
    2    // 3 rows
  );

  // Override animation states for 3x3 grid
  // Row 0: Idle (3 frames), Row 1: Running (3 frames), Row 2: Attacking (3 frames)
  animator.animations = {
    idle: { row: 0, frames: 3 },
    running: { row: 1, frames: 3 },
    attacking: { row: 2, frames: 3 }
  };

  return animator;
}

// Factory function to create sprite animators for skeleton boss
function createSkeletonBossAnimator() {
  const animator = new SpriteAnimator(
    '/assets/skeleton_boss.png',
    120, // sprite width
    160, // sprite height
    3,   // 3 columns
    2    // 2 rows
  );

  // Override animation states for 3x3 grid
  // Row 0: Idle (3 frames), Row 1: Running (3 frames), Row 2: Attacking (3 frames)
  animator.animations = {
    idle: { row: 0, frames: 3 },
    running: { row: 1, frames: 3 },
    attacking: { row: 2, frames: 3 }
  };

  return animator;
}

// Factory function to create sprite animators for Captain Scurvy (2x2 grid)
function createCaptainScurvyAnimator() {
  const animator = new SpriteAnimator(
    '/assets/captain_scurvy.png',
    120, // sprite width
    160, // sprite height
    2,   // 2 columns
    2    // 2 rows
  );

  // Override animation states for 2x2 grid
  // Row 0: Idle (2 frames), Row 1: Running (2 frames)
  animator.animations = {
    idle: { row: 0, frames: 2 },
    running: { row: 1, frames: 2 },
    attacking: { row: 1, frames: 2 } // Use running animation for attacking
  };

  return animator;
}

// Universal factory function to create animator based on entity type
function createAnimatorForEntity(entityType, entityId = '') {
  console.log(`🎨 Creating animator for entity type: ${entityType}, ID: ${entityId}`);

  switch (entityType) {
    case 'player':
      return createPlayerAnimator();
    case 'sword_skeleton_mob':
      return createSwordSkeletonAnimator();
    case 'gun_skeleton_mob':
    case 'pistol_skeleton_mob':
      return createPistolSkeletonAnimator();
    case 'skeleton_boss':
      return createSkeletonBossAnimator();
    case 'friendly_npc':
      return createCaptainScurvyAnimator();
    default:
      console.warn(`⚠️ Unknown entity type: ${entityType}, using player animator as fallback`);
      return createPlayerAnimator();
  }
}

// Export for use in other files
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SpriteAnimator,
    createPlayerAnimator,
    createSwordSkeletonAnimator,
    createPistolSkeletonAnimator,
    createSkeletonBossAnimator,
    createCaptainScurvyAnimator,
    createAnimatorForEntity
  };
}

// Make available globally for browser
if (typeof window !== 'undefined') {
  window.SpriteAnimator = SpriteAnimator;
  window.createPlayerAnimator = createPlayerAnimator;
  window.createSwordSkeletonAnimator = createSwordSkeletonAnimator;
  window.createPistolSkeletonAnimator = createPistolSkeletonAnimator;
  window.createSkeletonBossAnimator = createSkeletonBossAnimator;
  window.createCaptainScurvyAnimator = createCaptainScurvyAnimator;
  window.createAnimatorForEntity = createAnimatorForEntity;
}