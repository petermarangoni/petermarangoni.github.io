---
date: '2026-12-27T12:17:55Z'
draft: false
title: 'It was the internet all along'
description: 'How a Minecraft server for my siblings turned into a Proxmox homelab, and why the hardest problem turned out not to be the server at all.'
---

<!--
  Notes for while you write (they don't show on the site):
  - Images: ![what it shows, for screen readers](file.png "Caption shown under the image").
    The file goes in this folder. The diagram is network.svg, added with the diagram shortcode.
  - Change draft: true to draft: false (top of the file) when it's ready to publish.
-->

My siblings and I had been playing Minecraft together for a long time, always on free hosting platforms. When I learned that I could run the server on my own PC, I did that instead, and it worked for a while. But I was about to leave for university, my PC was staying at home, and I couldn't rely on it always being on, let alone control when it was.

So I started looking at other ways to host it, and that's when I came across Proxmox. This post is about what I built, what went wrong, and what I learned along the way.

## Why I built it

The more I read, the more I realised a server could do a lot more than host a game for me and my siblings:

- **Media:** I got curious about running my own media server, Jellyfin, with a few companion apps to organise the library.
- **Storage:** my iPhone kept running out of space, and I didn't want to pay for more iCloud storage. That's how I found **Nextcloud**.
- **Passwords:** my dad always struggles to store and remember his passwords. I knew about password managers but never fully trusted them, since your data lives on someone else's machine. Then I found **Vaultwarden**, which you can host yourself.

That last one is how the server got funded. I already had spare parts (a CPU, a GPU and a motherboard), and by convincing my dad that the server would give him a safe place for his passwords, he agreed to pay for the rest.

## The hardware

At the time of writing:

| Part | Model |
|------|-------|
| CPU | AMD Ryzen 5 5600GT (6 cores, 12 threads, integrated Radeon graphics) |
| Motherboard | ASRock B550M Pro4 |
| GPU | AMD Radeon RX 570 |
| RAM | 32 GB DDR4 |
| Storage | 500 GB NVMe SSD + 4 TB HDD |

![Proxmox node summary: CPU usage at 0.68% of 12 CPUs, RAM at 22.31 of 30.72 GiB, and 17.64 of 93.93 GiB of disk space used](node-summary.png "The node summary in Proxmox. It shows 30.72 GiB rather than 32 because part of the RAM is reserved by the system.")

## Setting it up

Setting up the server itself was not complicated. There are a lot of resources and community scripts online that make the process much easier. And in the era of AI we live in, even an unusual issue can often be resolved with a quick chat. AI helped me troubleshoot small problems, but for setting up containers the community scripts were far more useful.

![The Proxmox sidebar: containers for Vaultwarden, Minecraft, Nextcloud, media, Jellyfin, Hytale and server admin, plus one virtual machine and the storage pools](proxmox-sidebar.png "Every service runs in its own container.")

## The Minecraft server, and CGNAT

I started with just the Minecraft server. Moving the world files to the server took a moment to figure out, but in the end I copied them over from my Mac's terminal, which connected straight to the server over SSH. The setup was a bit long but not complex.

The real problem showed up later, when we wanted to invite a friend from a different network to play with us. After a lot of tedious testing and digging through the router's settings, I realised our internet was behind **CGNAT** (carrier-grade NAT): our ISP shares one public IP address between many customers. That meant port forwarding in the router settings could never work. I contacted our ISP, but they didn't offer a way around it, such as giving us our own public IP.

If you want to check whether your own connection is behind CGNAT:

```bash
# The public IP address the rest of the internet sees
curl ifconfig.me
# Compare it with the WAN IP on your router's status page. If they differ, and the
# router's address is between 100.64.0.0 and 100.127.255.255, you're behind CGNAT.
```

So I looked for alternatives, and that's when I read about **Tailscale** (my saviour!). Tailscale creates a private network between your devices, so anyone in the Tailscale network can reach the server as if they were at home. The drawback is some extra delay, but it works.

Every app I added afterwards was only reachable through Tailscale too. That meant I could use everything and manage the server while studying abroad. It's also a security decision: nothing on the server is exposed to the public internet. For something like Vaultwarden, which holds all of my dad's passwords, that matters.

{{< diagram "network.svg" "Everything is reached through Tailscale, so the router needs no open ports." >}}

## The stuttering problem

Next I set up the media server. At first I put everything in one container: Jellyfin and all its companion apps together. That did not work well. Jellyfin kept stuttering.

Moving Jellyfin into its own container improved performance, but it didn't fix the stuttering. Whenever someone watched something, the video would play for a few seconds, freeze for a second, then play again, in a constant loop.

I had many conversations with AI and read many articles that claimed to know the fix. Some suggested running all the apps in Docker inside the LXC container. I did that, and it did make things tidier: every app is defined in one compose file, and Watchtower keeps them all up to date automatically. But it did not fix the issue.

```yaml
# An excerpt from my compose file. Each app opts in to automatic updates with a label,
# and Watchtower updates every app that has it, every Sunday at 4 am.
services:
  bazarr:                # subtitles
    image: lscr.io/linuxserver/bazarr:latest
    labels:
      - "com.centurylinklabs.watchtower.enable=true"
    restart: unless-stopped

  watchtower:            # automatic updates
    image: nickfedor/watchtower
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    command: --label-enable --cleanup --schedule "0 0 4 * * 0"
```

Then I tested the media itself, and different files at different qualities gave different results. So the quality of the video mattered, which led me to hardware transcoding with a graphics card.

Originally the server had no dedicated GPU, since the CPU has integrated graphics. After learning what a GPU could do for media, I decided to add one. This was challenging, because I had to figure out how to get my specific GPU working with Jellyfin.

My first attempt didn't go well: I installed the wrong drivers for my GPU, so of course nothing worked. Even with the right ones in place, there were still a few settings to tweak in Jellyfin. This was one of the few times AI was no help at all, because it didn't know what Jellyfin's menus actually look like. What finally fixed it was good old written instructions, which told me exactly which options to tick.

In the end, hardware acceleration worked, and high-quality files that needed transcoding played smoothly. But files that didn't need transcoding still stuttered. Those use **direct play**: the device plays the file as it is, so the GPU isn't involved at all. That ruled out the server's hardware as the cause.

![Jellyfin's playback info: "Direct playing. The source file is entirely compatible with this client and the session is receiving the file without modifications."](direct-play.png "Direct play: the file is sent as it is, and the GPU isn't involved.")

![Jellyfin's playback info: "Transcoding. The media is being converted into a format that is compatible with the device that is playing the media." 19.9 Mbps, H264, AAC. Reason: the video's bitrate exceeds the limit.](transcoding.png "Transcoding: this file's bitrate was over the limit, so the server converted it on the fly. This is the work the GPU speeds up.")

## It was the internet all along

The only thing I hadn't ruled out was our home internet connection. I should probably have checked it earlier, but with the server being my new toy, I assumed my setup was the problem.

It turned out our internet was the main culprit. It was a mobile (cellular) connection over an eSIM, which made it far too unstable for streaming. At home we had often thought the internet was laggy, but even when gaming it was only the occasional lag spike, so we never looked into it. And I had always trusted my dad with the internet setup and never dug into how it worked.

So we changed our internet plan. Fibre wasn't available where we live at the time, so we switched to a landline connection with a stable 120 Mbps. That fixed playback for everything from 1080p to 4K. Very high-bitrate files would probably need a faster connection, or a stronger GPU for heavier transcoding, but most of our files play directly anyway.

Finally, we could watch everything without stuttering or lag spikes.

## A second node, and quorum

Later on I found an old Dell on a second-hand website. At the time DDR5 RAM was expensive, and this machine came with some, but the seller hadn't updated the price. The plan was to buy it for parts and sell them individually. Before that, though, I wanted to try it as a second node in my Proxmox setup, since I'd heard that's how most servers run, and Proxmox supports it.

So I joined the two machines into a cluster, and ran straight into all the issues. Whenever one of them shut off, the other one stopped working too, and the whole setup was a mess.

The reason is **quorum**. In a Proxmox cluster, every node gets a vote, and the cluster only keeps working while more than half of the votes are present. That stops two halves of a cluster from both making changes at the same time. With two nodes, one machine on its own only has one vote out of two, which isn't more than half. So when one node went down, the other locked itself down too. That's why clusters normally have three or more nodes, or a small extra device whose only job is to provide a third vote.

I got it working in the end, but since the main goal was always to sell the parts, I didn't keep it. Still, it was a successful experiment, and I now understand clusters a lot better. It's just not needed for now.

## What I learned

- **Check the simplest layer first.** I went through containers, Docker and GPU drivers, and the answer was the internet connection.
- **AI and documentation are good at different things.** AI is best for small issues that would otherwise take hours of digging through documentation. But for visual tasks, like finding the right options in Jellyfin's menus, it doesn't know what the screen actually looks like, and written instructions were far better.
- **CGNAT is more common than you think.** If port forwarding mysteriously doesn't work, check whether you even have a public IP.
- **Two nodes don't make a cluster.** A cluster needs a majority of votes to keep working, so with only two machines, losing either one stops both.
- **Not exposing services to the internet is a good default.** Tailscale solved CGNAT and kept everything private at the same time.

## What's next

The homelab is never really finished. Here's what I want to do next:

- **A better GPU for encoding.** The RX 570 does the job, but it's old: it can't encode AV1 or 10-bit HEVC, which most 4K and HDR files use. An Intel Arc card like the A310 is cheap, uses little power and is well supported in Jellyfin, so that's the plan.
- **A Tor Snowflake proxy.** Snowflake helps people in countries that censor the internet reach the Tor network. It only makes outgoing connections, so it works fine behind CGNAT, and it's an easy way for the server to do something useful for others.
- **A SIEM for my own lab.** A SIEM (security information and event management) collects the logs from all my containers in one place and alerts me when something looks suspicious, like repeated failed logins. I want to set up Wazuh, an open-source one, which is the same kind of tool security teams use at work.
- **A honeypot.** A honeypot is a machine that looks like an easy target but exists only to be attacked, so you can watch what attackers do. With AI now being used to scan for and attack vulnerable machines automatically, I want to see how long it takes before mine gets found, how many attacks come in, and what they try. I'll run it on a cheap cloud server rather than at home, so it stays far away from my real setup. That one will get its own write-up.

Thank you for reading!
