/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store/useGameStore';
import { computeCurl } from '../utils/curlNoise';

const MAX_PARTICLES = 25000;
const PARTICLE_LIFETIME = 3.5;

interface Particle {
  active: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  color: THREE.Color;
  baseColor: THREE.Color;
  life: number;
}

export function Particles({ mousePosRef }: { mousePosRef: React.MutableRefObject<THREE.Vector3 | null> }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const particleTexture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.25, 'rgba(255,255,255,0.7)');
    gradient.addColorStop(0.6, 'rgba(255,255,255,0.15)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }, []);

  useEffect(() => {
    if (meshRef.current) {
      const color = new THREE.Color();
      for (let i = 0; i < MAX_PARTICLES; i++) {
        meshRef.current.setColorAt(i, color);
      }
      if (meshRef.current.instanceColor) {
        meshRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, []);

  const myColor = useGameStore((state) => state.myColor);
  const forceFields = useGameStore((state) => state.forceFields);

  const particles = useMemo(() => {
    const arr: Particle[] = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      arr.push({
        active: false,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        color: new THREE.Color(),
        baseColor: new THREE.Color(),
        life: 0,
      });
    }
    return arr;
  }, []);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const spawnIndex = useRef(0);

  const spawnParticle = (pos: THREE.Vector3, colorHex: string, speedMultiplier = 1.0) => {
    const p = particles[spawnIndex.current];
    p.active = true;
    p.position.copy(pos);
    p.position.x += (Math.random() - 0.5) * 0.4 * speedMultiplier;
    p.position.y += (Math.random() - 0.5) * 0.4 * speedMultiplier;
    p.position.z += (Math.random() - 0.5) * 0.4 * speedMultiplier;

    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos((Math.random() * 2) - 1);
    const speed = (0.5 + Math.random() * 4.5) * speedMultiplier;
    p.velocity.set(
      Math.sin(phi) * Math.cos(theta) * speed,
      Math.sin(phi) * Math.sin(theta) * speed,
      Math.cos(phi) * speed
    );
    p.color.set(colorHex);
    p.baseColor.set(colorHex);
    p.life = PARTICLE_LIFETIME * (0.5 + Math.random() * 0.7);
    spawnIndex.current = (spawnIndex.current + 1) % MAX_PARTICLES;
  };

  useFrame((state, delta) => {
    if (!meshRef.current) return;

    const storeState = useGameStore.getState();
    const bursts = storeState.bursts;
    if (bursts.length > 0) {
      bursts.forEach(burst => {
        const bPos = new THREE.Vector3(burst.position.x, burst.position.y, burst.position.z);
        const speedScale = burst.count > 400 ? 1.8 : 1.2;
        for (let i = 0; i < burst.count; i++) {
          spawnParticle(bPos, burst.color, speedScale);
        }
      });
      storeState.clearBursts();
    }

    if (Math.random() < 0.35) {
      const ambientPos = new THREE.Vector3(
        (Math.random() - 0.5) * 45,
        (Math.random() - 0.5) * 30,
        (Math.random() - 0.5) * 15
      );
      spawnParticle(ambientPos, myColor, 0.2);
    }

    const activeForces = Object.values(forceFields);
    activeForces.forEach(force => {
      if (force.type === 'attractor' && Math.random() < 0.8) {
        const fPos = new THREE.Vector3(force.position.x, force.position.y, force.position.z);
        for (let j = 0; j < 3; j++) {
          const angle = Math.random() * Math.PI * 2;
          const radius = 0.5 + Math.random() * 2.5;
          const orbitPos = new THREE.Vector3(
            fPos.x + Math.cos(angle) * radius,
            fPos.y + Math.sin(angle) * radius,
            fPos.z + (Math.random() - 0.5) * 0.8
          );
          spawnParticle(orbitPos, force.color, 0.4);
        }
      }
    });

    const up = new THREE.Vector3(0, 1, 0);
    const quaternion = new THREE.Quaternion();
    const emberColor = new THREE.Color('#ff2200');

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = particles[i];
      if (!p.active) {
        dummy.position.set(0, 0, 0);
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
        continue;
      }

      p.life -= delta;
      if (p.life <= 0) {
        p.active = false;
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const curl = computeCurl(p.position.x * 0.25, p.position.y * 0.25, p.position.z * 0.25);
      p.velocity.add(curl.multiplyScalar(delta * 4.2));

      for (const force of activeForces) {
        const fPos = new THREE.Vector3(force.position.x, force.position.y, force.position.z);
        const dir = new THREE.Vector3().subVectors(fPos, p.position);
        const distSq = dir.lengthSq();
        if (distSq > 0.05 && distSq < 480) {
          dir.normalize();
          const strength = 120.0 / distSq;
          if (force.type === 'attractor') {
            p.velocity.add(dir.multiplyScalar(strength * delta));
            if (distSq < 15) p.baseColor.lerp(new THREE.Color(force.color), 0.04);
          } else {
            p.velocity.sub(dir.multiplyScalar(strength * delta));
          }
        }
      }

      p.velocity.multiplyScalar(0.975);
      p.position.addScaledVector(p.velocity, delta);

      const lifeRatio = p.life / PARTICLE_LIFETIME;
      p.color.copy(p.baseColor);
      p.color.lerp(emberColor, Math.pow(1 - Math.max(0, Math.min(1, lifeRatio)), 1.8));

      dummy.position.copy(p.position);
      const speed = p.velocity.length();
      const scale = (p.life / PARTICLE_LIFETIME) * 0.095;
      const stretch = Math.min(3.5, Math.max(1, speed * 0.12));
      dummy.scale.set(scale, scale, scale * stretch);

      if (speed > 0.01) {
        const dir = p.velocity.clone().normalize();
        quaternion.setFromUnitVectors(up, dir);
        dummy.quaternion.copy(quaternion);
      }

      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
      meshRef.current.setColorAt(i, p.color);
    }

    meshRef.current.instanceMatrix.needsUpdate = true;
    if (meshRef.current.instanceColor) {
      meshRef.current.instanceColor.needsUpdate = true;
    }
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, MAX_PARTICLES]}>
      <sphereGeometry args={[1, 16, 16]} />
      <meshBasicMaterial
        map={particleTexture}
        transparent
        opacity={0.8}
        blending={THREE.AdditiveBlending}
        depthWrite={false}
      />
    </instancedMesh>
  );
}
