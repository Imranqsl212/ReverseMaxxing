"""Generate the loop engraving on the start page from a trefoil centreline."""
from math import sin, cos, tau, sqrt


def point(t):
    x, y = sin(t) + 2*sin(2*t), cos(t) - 2*cos(2*t)
    a = -.36
    return (x*cos(a)-y*sin(a), x*sin(a)+y*cos(a), -1.14*sin(3*t))


def unit(v):
    norm = sqrt(sum(i*i for i in v))
    return tuple(i/norm for i in v)


def draw(path):
    rings = []
    for i in range(216):
        t = i*tau/216
        x,y,z = point(t)
        dx,dy,dz = unit([a-b for a,b in zip(point(t+.001),point(t-.001))])
        nx,ny,_ = unit((-dy,dx,0))
        u = nx,ny,0
        v = -ny*dz,nx*dz,dx*ny-dy*nx
        def vertices():
            for n in range(52):
                a = tau*n/52
                offsets = [.74*(cos(a)*p+sin(a)*q) for p,q in zip(u,v)]
                yield f'{350+103*(x+offsets[0]):.1f},{381+103*(y+offsets[1]):.1f}'
        level = .15+.85*((z+1.14)/2.28)**.84
        color = '#'+''.join(f'{int(level*c):02x}' for c in (206,255,110))
        rings.append((z,f'<polygon points="{" ".join(vertices())}" fill="#060706" stroke="{color}" stroke-width="1.85"/>'))
    path.write_text('\n'.join(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 770 770">',
        *(ring for _,ring in sorted(rings)), '</svg>']))
